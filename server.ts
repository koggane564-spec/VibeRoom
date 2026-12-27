import { createServer } from 'node:http';
import next from 'next';
import { attachSocketServer } from './lib/server/socket-handler';

const dev = process.env.NODE_ENV !== 'production';
const hostname = process.env.HOST || '0.0.0.0';
const port = Number(process.env.PORT || 3000);

async function main() {
  const app = next({ dev, hostname, port });
  const handle = app.getRequestHandler();

  await app.prepare();
  // Must be called after prepare() — Next.js initialises its router there.
  const upgradeHandler =
    typeof app.getUpgradeHandler === 'function' ? app.getUpgradeHandler() : null;

  const httpServer = createServer((req, res) => {
    handle(req, res).catch((error) => {
      console.error('[next] request failed', error);
      if (!res.headersSent) res.statusCode = 500;
      res.end('Internal server error');
    });
  });

  // Socket.IO attaches its own "upgrade" listener for /socket.io.
  const io = attachSocketServer(httpServer);

  httpServer.on('upgrade', (req, socket, head) => {
    if (req.url?.startsWith('/socket.io')) return;
    if (upgradeHandler) upgradeHandler(req, socket, head);
    else socket.destroy();
  });

  httpServer.listen(port, hostname, () => {
    console.log(`\n  VibeRoom is ready`);
    console.log(`  Local:   http://localhost:${port}`);
    console.log(`  Mode:    ${dev ? 'development' : 'production'}\n`);
  });

  const shutdown = () => {
    io.close();
    httpServer.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((error) => {
  console.error('Failed to start VibeRoom:', error);
  process.exit(1);
});
