require('dotenv').config();
const http = require('http');
const { createApp } = require('./app');

async function startServer() {
  const { app, env, metrics } = createApp();
  const server = http.createServer(app);
  return { app, env, metrics, server, shutdown: async () => new Promise((r) => server.close(r)) };
}

if (require.main === module) {
  startServer().then(({ server, env }) => {
    server.listen(env.port, () => {
      console.log(`Synapse server listening on port ${env.port} (${env.nodeEnv})`);
    });
  });
}

module.exports = { startServer };
