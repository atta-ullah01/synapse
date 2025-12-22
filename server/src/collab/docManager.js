const Y = require('yjs');
const syncProtocol = require('y-protocols/sync');
const awarenessProtocol = require('y-protocols/awareness');
const encoding = require('lib0/encoding');
const decoding = require('lib0/decoding');
const { detectLanguageFromFilename } = require('../utils/languages');

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;

function sendBinary(ws, payload) {
  if (ws.readyState === ws.OPEN) {
    ws.send(payload, (err) => {
      if (err) {
        try {
          ws.terminate();
        } catch {
          // Ignore close errors
        }
      }
    });
  }
}

/**
 * Manages live Y.Doc rooms in memory backed by PostgreSQL Append-Only WAL + Compaction
 * (`crdtStore`), SyncBus cross-instance pub/sub, and server-side viewer write protection.
 */
class DocManager {
  constructor({
    crdtStore,
    syncBus,
    metrics = null,
    flushDebounceMs = 1500,
    flushMaxWaitMs = 8000,
    evictIdleMs = 30000,
    compactOpsThreshold = 200,
    logger = console,
  } = {}) {
    this.crdtStore = crdtStore;
    this.syncBus = syncBus;
    this.metrics = metrics;
    this.flushDebounceMs = flushDebounceMs;
    this.flushMaxWaitMs = flushMaxWaitMs;
    this.evictIdleMs = evictIdleMs;
    this.compactOpsThreshold = compactOpsThreshold;
    this.logger = logger;

    this.rooms = new Map();
    this.loadingPromises = new Map();
  }

  getActiveDocCount() {
    return this.rooms.size;
  }

  async getOrLoadRoom(roomId) {
    const existing = this.rooms.get(roomId);
    if (existing) {
      if (existing.evictTimer) {
        clearTimeout(existing.evictTimer);
        existing.evictTimer = null;
      }
      return existing;
    }

    if (this.loadingPromises.has(roomId)) {
      return this.loadingPromises.get(roomId);
    }

    const loadPromise = this._loadRoomFromStore(roomId).finally(() => {
      this.loadingPromises.delete(roomId);
    });
    this.loadingPromises.set(roomId, loadPromise);
    return loadPromise;
  }

  async _loadRoomFromStore(roomId) {
    const loaded = await this.crdtStore.loadRoomDoc(roomId);
    const { roomPk, ydoc, fileLanguages, lastFlushedStateVector, walUpdatesCount } = loaded;
    const awareness = new awarenessProtocol.Awareness(ydoc);

    const entry = {
      roomId,
      roomPk,
      ydoc,
      awareness,
      fileLanguages,
      lastFlushedStateVector,
      walUpdatesCount,
      clients: new Map(),
      dirty: false,
      opsSinceCompact: 0,
      firstDirtyAt: 0,
      debounceTimer: null,
      maxWaitTimer: null,
      evictTimer: null,
      flushInFlight: null,
      unsubscribeBus: null,
    };

    const onDocUpdate = (update, origin) => {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MSG_SYNC);
      syncProtocol.writeUpdate(encoder, update);
      const encodedFrame = encoding.toUint8Array(encoder);

      for (const clientWs of entry.clients.keys()) {
        if (clientWs !== origin) {
          sendBinary(clientWs, encodedFrame);
        }
      }

      if (this.syncBus && origin !== 'redis-bus' && origin !== 'db-hydrate') {
        Promise.resolve(this.syncBus.publish(roomId, 'sync', update)).catch((err) => {
          this.logger.error(`[collab] SyncBus publish failed for ${roomId}:`, err.message);
        });
      }

      if (origin !== 'db-hydrate') {
        entry.opsSinceCompact += 1;
        this._scheduleFlush(entry);
      }
    };

    const onAwarenessUpdate = ({ added, updated, removed }, origin) => {
      const changedClients = added.concat(updated).concat(removed);
      const clientSet = entry.clients.get(origin);
      if (clientSet) {
        for (const cid of added) clientSet.awarenessClientIds.add(cid);
        for (const cid of updated) clientSet.awarenessClientIds.add(cid);
        for (const cid of removed) clientSet.awarenessClientIds.delete(cid);
      }

      const awarenessPayload = awarenessProtocol.encodeAwarenessUpdate(awareness, changedClients);
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MSG_AWARENESS);
      encoding.writeVarUint8Array(encoder, awarenessPayload);
      const encodedFrame = encoding.toUint8Array(encoder);

      for (const clientWs of entry.clients.keys()) {
        if (clientWs !== origin) {
          sendBinary(clientWs, encodedFrame);
        }
      }

      if (this.syncBus && origin !== 'redis-bus') {
        Promise.resolve(this.syncBus.publish(roomId, 'awareness', awarenessPayload)).catch((err) => {
          this.logger.error(`[collab] Awareness publish failed for ${roomId}:`, err.message);
        });
      }
    };

    ydoc.on('update', onDocUpdate);
    awareness.on('update', onAwarenessUpdate);

    if (this.syncBus) {
      entry.unsubscribeBus = await this.syncBus.subscribe(roomId, ({ kind, data }) => {
        if (!this.rooms.has(roomId)) return;
        try {
          if (kind === 'sync') {
            Y.applyUpdate(ydoc, data, 'redis-bus');
          } else if (kind === 'awareness') {
            awarenessProtocol.applyAwarenessUpdate(awareness, data, 'redis-bus');
          }
        } catch (err) {
          this.logger.error(`[collab] SyncBus ${kind} apply error for ${roomId}:`, err.message);
        }
      });
    }

    this.rooms.set(roomId, entry);
    this._updateDocGauge();
    return entry;
  }

  _updateDocGauge() {
    if (this.metrics) {
      this.metrics.set('yjs_active_docs', this.rooms.size);
    }
  }

  _scheduleFlush(entry) {
    entry.dirty = true;
    if (!entry.firstDirtyAt) entry.firstDirtyAt = Date.now();

    if (entry.debounceTimer) clearTimeout(entry.debounceTimer);
    entry.debounceTimer = setTimeout(() => {
      this.flushRoom(entry.roomId).catch((err) => {
        this.logger.error(`[collab] Debounced WAL flush failed for ${entry.roomId}:`, err.message);
      });
    }, this.flushDebounceMs);
    entry.debounceTimer.unref?.();

    if (!entry.maxWaitTimer) {
      entry.maxWaitTimer = setTimeout(() => {
        this.flushRoom(entry.roomId).catch((err) => {
          this.logger.error(`[collab] Max-wait WAL flush failed for ${entry.roomId}:`, err.message);
        });
      }, this.flushMaxWaitMs);
      entry.maxWaitTimer.unref?.();
    }
  }

  _clearFlushTimers(entry) {
    if (entry.debounceTimer) {
      clearTimeout(entry.debounceTimer);
      entry.debounceTimer = null;
    }
    if (entry.maxWaitTimer) {
      clearTimeout(entry.maxWaitTimer);
      entry.maxWaitTimer = null;
    }
    entry.firstDirtyAt = 0;
  }

  materializeFiles(entry) {
    const filesMap = entry.ydoc.getMap('files');
    const files = [];
    filesMap.forEach((yVal, name) => {
      files.push({
        name,
        content: typeof yVal?.toString === 'function' ? yVal.toString() : String(yVal || ''),
        language: entry.fileLanguages.get(name) || detectLanguageFromFilename(name),
      });
    });
    return files;
  }

  async flushRoom(roomId, { forceCompact = false } = {}) {
    const entry = this.rooms.get(roomId);
    if (!entry) return false;
    if (entry.flushInFlight) return entry.flushInFlight;

    const shouldCompact =
      forceCompact && (entry.dirty || entry.walUpdatesCount > 0 || entry.opsSinceCompact > 0)
        ? true
        : entry.walUpdatesCount + entry.opsSinceCompact >= this.compactOpsThreshold;

    if (!entry.dirty && !shouldCompact) return false;

    const run = (async () => {
      this._clearFlushTimers(entry);
      const wasDirty = entry.dirty;
      entry.dirty = false;

      try {
        if (shouldCompact) {
          const res = await this.crdtStore.compactRoom(
            entry.roomPk,
            entry.ydoc,
            this.materializeFiles(entry),
          );
          entry.lastFlushedStateVector = res.nextStateVector;
          entry.opsSinceCompact = 0;
          entry.walUpdatesCount = 0;
          if (this.metrics) this.metrics.inc('yjs_compactions_total');
          return true;
        }

        if (wasDirty) {
          const res = await this.crdtStore.appendDelta(
            entry.roomPk,
            entry.ydoc,
            entry.lastFlushedStateVector,
          );
          entry.lastFlushedStateVector = res.nextStateVector;
          if (res.appended) {
            entry.walUpdatesCount += 1;
            if (this.metrics) this.metrics.inc('yjs_wal_appends_total');
          }
          return res.appended;
        }
        return false;
      } catch (err) {
        entry.dirty = true;
        if (this.metrics) this.metrics.inc('yjs_flush_errors_total');
        throw err;
      } finally {
        entry.flushInFlight = null;
      }
    })();

    entry.flushInFlight = run;
    return run;
  }

  async handleConnection(ws, auth) {
    // Capture synchronous WS frames arriving while async PostgreSQL hydration completes
    const pendingMessages = [];
    let closedEarly = false;
    const earlyMessageListener = (raw) => pendingMessages.push(raw);
    const earlyCloseListener = () => {
      closedEarly = true;
    };
    ws.on('message', earlyMessageListener);
    ws.on('close', earlyCloseListener);

    let entry;
    try {
      entry = await this.getOrLoadRoom(auth.roomId);
    } catch (err) {
      ws.off('message', earlyMessageListener);
      ws.off('close', earlyCloseListener);
      throw err;
    }

    ws.off('message', earlyMessageListener);
    ws.off('close', earlyCloseListener);
    if (closedEarly || ws.readyState !== ws.OPEN) return;

    const clientRecord = { auth, awarenessClientIds: new Set() };
    entry.clients.set(ws, clientRecord);
    const canWrite = auth.role === 'owner' || auth.role === 'editor';

    const processMessage = (rawData) => {
      try {
        const bytes = rawData instanceof Uint8Array ? rawData : new Uint8Array(rawData);
        const decoder = decoding.createDecoder(bytes);
        const encoder = encoding.createEncoder();
        const messageType = decoding.readVarUint(decoder);

        if (messageType === MSG_SYNC) {
          const syncType = decoding.readVarUint(decoding.createDecoder(bytes.subarray(decoder.pos)));
          if (
            (syncType === syncProtocol.messageYjsSyncStep2 ||
              syncType === syncProtocol.messageYjsUpdate) &&
            !canWrite
          ) {
            if (this.metrics) this.metrics.inc('ws_unauthorized_writes_dropped_total');
            return;
          }

          encoding.writeVarUint(encoder, MSG_SYNC);
          syncProtocol.readSyncMessage(decoder, encoder, entry.ydoc, ws);
          if (encoding.length(encoder) > 1) {
            sendBinary(ws, encoding.toUint8Array(encoder));
          }
          return;
        }

        if (messageType === MSG_AWARENESS) {
          const update = decoding.readVarUint8Array(decoder);
          awarenessProtocol.applyAwarenessUpdate(entry.awareness, update, ws);
        }
      } catch (err) {
        this.logger.warn(`[collab] Malformed WS message in ${auth.roomId}: ${err.message}`);
      }
    };

    ws.on('message', processMessage);

    ws.on('close', () => {
      const rec = entry.clients.get(ws);
      entry.clients.delete(ws);

      if (rec && rec.awarenessClientIds.size > 0) {
        awarenessProtocol.removeAwarenessStates(
          entry.awareness,
          Array.from(rec.awarenessClientIds),
          null,
        );
      }

      if (entry.clients.size === 0) {
        this.flushRoom(entry.roomId, { forceCompact: false }).catch((err) => {
          this.logger.error(`[collab] Disconnect WAL flush failed for ${entry.roomId}:`, err.message);
        });
        entry.evictTimer = setTimeout(() => {
          this.evictRoom(entry.roomId, { flush: true }).catch(() => {});
        }, this.evictIdleMs);
        entry.evictTimer.unref?.();
      }
    });

    const syncEncoder = encoding.createEncoder();
    encoding.writeVarUint(syncEncoder, MSG_SYNC);
    syncProtocol.writeSyncStep1(syncEncoder, entry.ydoc);
    sendBinary(ws, encoding.toUint8Array(syncEncoder));

    const awarenessStates = entry.awareness.getStates();
    if (awarenessStates.size > 0) {
      const awarenessEncoder = encoding.createEncoder();
      encoding.writeVarUint(awarenessEncoder, MSG_AWARENESS);
      encoding.writeVarUint8Array(
        awarenessEncoder,
        awarenessProtocol.encodeAwarenessUpdate(entry.awareness, Array.from(awarenessStates.keys())),
      );
      sendBinary(ws, encoding.toUint8Array(awarenessEncoder));
    }

    for (const queued of pendingMessages) {
      processMessage(queued);
    }
  }

  async syncCreateFile(roomId, fileObj) {
    const entry = this.rooms.get(roomId);
    if (!entry) return;
    entry.fileLanguages.set(fileObj.name, fileObj.language);
    entry.ydoc.transact(() => {
      const filesMap = entry.ydoc.getMap('files');
      if (!filesMap.has(fileObj.name)) {
        filesMap.set(fileObj.name, new Y.Text(fileObj.content || ''));
      }
    }, 'rest-sync');
  }

  async syncDeleteFile(roomId, fileName) {
    const entry = this.rooms.get(roomId);
    if (!entry) return;
    entry.fileLanguages.delete(fileName);
    entry.ydoc.transact(() => {
      entry.ydoc.getMap('files').delete(fileName);
    }, 'rest-sync');
  }

  async syncReplaceFiles(roomId, files) {
    const entry = this.rooms.get(roomId);
    if (!entry) return;
    const targetNames = new Set(files.map((f) => f.name));
    entry.ydoc.transact(() => {
      const filesMap = entry.ydoc.getMap('files');
      for (const key of Array.from(filesMap.keys())) {
        if (!targetNames.has(key)) {
          filesMap.delete(key);
          entry.fileLanguages.delete(key);
        }
      }
      for (const f of files) {
        entry.fileLanguages.set(f.name, f.language);
        const existingText = filesMap.get(f.name);
        if (existingText && typeof existingText.toString === 'function') {
          const cur = existingText.toString();
          if (cur !== (f.content || '')) {
            existingText.delete(0, existingText.length);
            existingText.insert(0, f.content || '');
          }
        } else {
          filesMap.set(f.name, new Y.Text(f.content || ''));
        }
      }
    }, 'rest-sync');
  }

  async evictRoom(roomId, { flush = true, compact = true } = {}) {
    const entry = this.rooms.get(roomId);
    if (!entry) return;
    if (entry.evictTimer) {
      clearTimeout(entry.evictTimer);
      entry.evictTimer = null;
    }
    if (flush) {
      await this.flushRoom(roomId, { forceCompact: compact });
    } else {
      this._clearFlushTimers(entry);
    }

    if (typeof entry.unsubscribeBus === 'function') {
      await entry.unsubscribeBus();
    }
    entry.awareness.destroy();
    entry.ydoc.destroy();
    this.rooms.delete(roomId);
    this._updateDocGauge();
  }

  async shutdownAll() {
    const roomIds = Array.from(this.rooms.keys());
    await Promise.allSettled(roomIds.map((id) => this.evictRoom(id, { flush: true, compact: true })));
  }
}

module.exports = { DocManager, MSG_SYNC, MSG_AWARENESS };
