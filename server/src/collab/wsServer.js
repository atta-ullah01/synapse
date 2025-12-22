const { WebSocketServer } = require('ws');

function rejectUpgrade(socket, statusCode, reason) {
  if (socket.writable) {
    socket.write(`HTTP/1.1 ${statusCode} ${reason}\r\nConnection: close\r\n\r\n`);
  }
  socket.destroy();
}

function createCollabWsServer({
  server,
  docManager,
  ticketStore,
  metrics,
  pathPrefix = '/doc/',
  heartbeatMs = 30_000,
  maxPayloadBytes = 1024 * 1024,
} = {}) {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: maxPayloadBytes,
  });

  wss.on('connection', async (ws, _req, auth) => {
    ws.isAlive = true;
    ws.synapseAuth = auth;

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    if (metrics) {
      metrics.inc('ws_connections_total');
      metrics.set('ws_connections_active', wss.clients.size);
    }

    ws.on('close', () => {
      if (metrics) {
        metrics.set('ws_connections_active', wss.clients.size);
      }
    });

    try {
      await docManager.handleConnection(ws, auth);
    } catch (err) {
      console.error(`[ws] Failed initializing session for room ${auth.roomId}:`, err.message);
      if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) {
        ws.close(1011, 'Room initialization failed');
      }
    }
  });

  const onUpgrade = async (req, socket, head) => {
    try {
      const host = req.headers.host || 'localhost';
      const parsedUrl = new URL(req.url || '/', `http://${host}`);

      if (!parsedUrl.pathname.startsWith(pathPrefix)) {
        rejectUpgrade(socket, 404, 'Not Found');
        return;
      }

      const rawRoomId = decodeURIComponent(parsedUrl.pathname.slice(pathPrefix.length));
      const roomId = rawRoomId.split('/').filter(Boolean)[0] || '';
      const ticket = parsedUrl.searchParams.get('ticket') || '';

      if (!roomId || !ticket || !ticketStore) {
        rejectUpgrade(socket, 401, 'Unauthorized');
        return;
      }

      const grant = await ticketStore.consume(ticket);
      if (!grant || grant.roomId !== roomId) {
        rejectUpgrade(socket, 401, 'Unauthorized');
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req, grant);
      });
    } catch (err) {
      console.error('[ws] Upgrade error:', err.message);
      rejectUpgrade(socket, 500, 'Internal Server Error');
    }
  };

  server.on('upgrade', onUpgrade);

  const heartbeatInterval = setInterval(() => {
    for (const client of wss.clients) {
      if (client.isAlive === false) {
        client.terminate();
        continue;
      }
      client.isAlive = false;
      try {
        client.ping();
      } catch {
        client.terminate();
      }
    }
  }, heartbeatMs);
  heartbeatInterval.unref?.();

  async function close() {
    clearInterval(heartbeatInterval);
    server.off('upgrade', onUpgrade);
    for (const client of wss.clients) {
      try {
        client.close(1001, 'Server shutting down');
      } catch {
        client.terminate();
      }
    }
    await new Promise((resolve) => wss.close(resolve));
  }

  return { wss, close };
}

module.exports = { createCollabWsServer };
