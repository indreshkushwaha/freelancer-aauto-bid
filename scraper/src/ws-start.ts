import { launchBrowser, closeBrowser } from './browser.js';
import { startWsListener } from './ws-listener.js';
import { startAll, stopAll } from './tab-manager.js';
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
    stopAll();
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

  // Start the WS listener (captures new projects -> pushes to backend queue)
  await startWsListener(ctx);

  // Start the Bidding Workers in WS-Only mode (consumes from queue -> places bids)
  log.info('[WS] Starting bidding workers in WS-only mode (scraping disabled)...');
  await startAll(ctx, 'ws-only');

  // Keep alive until stopped
  await shutdown();
}

main().catch((e) => {
  log.error('Fatal: ' + (e as Error).message);
  console.error(e);
  process.exit(1);
});
