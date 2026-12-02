// Vercel serverless entry: boots the Fastify app once per instance and hands
// requests to its Node server. Migrations run out-of-band (npm run migrate),
// so cold starts only build the app and await ready().
const { buildServer } = require('../dist/server.js');

let server;

async function getServer() {
  if (!server) {
    const app = buildServer();
    await app.ready();
    server = app.server;
  }
  return server;
}

module.exports = async (req, res) => {
  const s = await getServer();
  s.emit('request', req, res);
};
