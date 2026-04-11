import { launchBrowser, closeBrowser } from './browser.js';
import { startWsListener } from './ws-listener.js';
import * as backend from './backend-client.js';
import * as log from './logger.js';

async function main(): Promise<void> {
  log.section('Freelancer WS Listener (standalone process)');

  // Check backend is reachable before opening browser
  log.info('Checking backend health...');
  const health = await backend.checkHealth();
  log.printHealth(health.ok, health.ollamaOk);
  if (!health.ok) {
    log.error('Backend is not reachable. Start it first: cd backend && npm run start:dev');
    process.exit(1);
  }

  // Launch browser (uses same persistent Firefox profile as index.ts)
  const ctx = await launchBrowser();

  // Graceful shutdown
  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('');
    log.info('[WS] Shutting down...');
    await closeBrowser();
    log.ok('[WS] Done');
    process.exit(0);
  };

  process.on('SIGINT',  () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
  process.on('unhandledRejection', (err) => {
    if (shuttingDown) return;
    log.error('[WS] Unhandled: ' + String(err));
  });

  // Start the WS listener — this is all this process does
  await startWsListener(ctx);

  // Keep the process alive; WS events drive everything from here
  log.info('[WS] Waiting for real-time project notifications... (Ctrl+C to stop)');
  await new Promise<void>(() => { /* runs until SIGINT */ });
}

main().catch((e) => {
  log.error('Fatal: ' + (e as Error).message);
  console.error(e);
  process.exit(1);
});
