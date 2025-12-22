const { randomUUID } = require('crypto');
const EventEmitter = require('events');
const { createClient } = require('redis');

class InMemorySyncBus {
  constructor() {
    this.emitter = new EventEmitter();
    this.emitter.setMaxListeners(200);
    this.instanceId = randomUUID();
  }

  async connect() {
    return this;
  }

  async subscribe(roomId, handler) {
    this.emitter.on(`room:${roomId}`, handler);
    return () => {
      this.emitter.off(`room:${roomId}`, handler);
    };
  }

  async publish(roomId, kind, payloadUint8) {
    this.emitter.emit(`local:${roomId}`, { originId: this.instanceId, kind, data: payloadUint8 });
  }

  health() {
    return { mode: 'memory', connected: true, instanceId: this.instanceId };
  }

  async close() {
    this.emitter.removeAllListeners();
  }
}

class RedisSyncBus {
  constructor({ redisUrl, instanceId = randomUUID(), logger = console } = {}) {
    if (!redisUrl) throw new Error('RedisSyncBus requires redisUrl');
    this.redisUrl = redisUrl;
    this.instanceId = instanceId;
    this.logger = logger;
    this.pubClient = createClient({ url: redisUrl });
    this.subClient = createClient({ url: redisUrl });
    this.roomHandlers = new Map();
    this.connected = false;
  }

  async connect() {
    if (this.connected) return this;
    this.pubClient.on('error', (err) => this.logger.error('[redis-pub]', err.message));
    this.subClient.on('error', (err) => this.logger.error('[redis-sub]', err.message));
    await Promise.all([this.pubClient.connect(), this.subClient.connect()]);
    this.connected = true;
    return this;
  }

  static channelFor(roomId) {
    return `synapse:collab:${roomId}`;
  }

  async subscribe(roomId, handler) {
    if (!this.connected) await this.connect();
    const channel = RedisSyncBus.channelFor(roomId);
    let entry = this.roomHandlers.get(roomId);

    if (!entry) {
      const handlers = new Set();
      const redisListener = (rawMessage) => {
        const sep1 = rawMessage.indexOf('|');
        const sep2 = sep1 === -1 ? -1 : rawMessage.indexOf('|', sep1 + 1);
        if (sep1 === -1 || sep2 === -1) return;

        const originId = rawMessage.slice(0, sep1);
        if (originId === this.instanceId) return;

        const kind = rawMessage.slice(sep1 + 1, sep2);
        const b64 = rawMessage.slice(sep2 + 1);
        const data = new Uint8Array(Buffer.from(b64, 'base64'));
        for (const h of handlers) {
          h({ originId, kind, data });
        }
      };

      entry = { handlers, redisListener, channel };
      this.roomHandlers.set(roomId, entry);
      await this.subClient.subscribe(channel, redisListener);
    }

    entry.handlers.add(handler);

    return async () => {
      const current = this.roomHandlers.get(roomId);
      if (!current) return;
      current.handlers.delete(handler);
      if (current.handlers.size === 0) {
        this.roomHandlers.delete(roomId);
        if (this.connected) {
          await this.subClient.unsubscribe(channel, current.redisListener);
        }
      }
    };
  }

  async publish(roomId, kind, payloadUint8) {
    if (!this.connected) return;
    const channel = RedisSyncBus.channelFor(roomId);
    const b64 = Buffer.from(payloadUint8).toString('base64');
    await this.pubClient.publish(channel, `${this.instanceId}|${kind}|${b64}`);
  }

  health() {
    return {
      mode: 'redis',
      connected: this.connected && this.pubClient.isReady && this.subClient.isReady,
      instanceId: this.instanceId,
      subscribedRooms: this.roomHandlers.size,
    };
  }

  async close() {
    this.connected = false;
    for (const [roomId, entry] of this.roomHandlers.entries()) {
      try {
        if (this.subClient.isReady) {
          await this.subClient.unsubscribe(entry.channel, entry.redisListener);
        }
      } catch {
        // Ignore shutdown unsubscribe error
      }
      this.roomHandlers.delete(roomId);
    }
    await Promise.allSettled([
      this.pubClient.isOpen ? this.pubClient.quit() : Promise.resolve(),
      this.subClient.isOpen ? this.subClient.quit() : Promise.resolve(),
    ]);
  }
}

async function createSyncBus({ redisUrl = '', logger = console } = {}) {
  if (!redisUrl) {
    return new InMemorySyncBus();
  }
  const bus = new RedisSyncBus({ redisUrl, logger });
  await bus.connect();
  return bus;
}

module.exports = { InMemorySyncBus, RedisSyncBus, createSyncBus };
