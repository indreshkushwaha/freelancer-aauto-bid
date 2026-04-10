import { cfg } from './config.js';
import { launchBrowser, closeBrowser } from './browser.js';
import { startAll, stopAll } from './tab-manager.js';
import { startWsListener } from './ws-listener.js';
import * as backend from './backend-client.js';
import * as log from './logger.js';

async function main(): Promise<void> {
  log.section('Freelancer Auto-Bidder (Playwright)');
  log.info(`Site:     ${cfg.freelancerSite}`);
  log.info(`Roles:    ${cfg.roles.join(', ')}`);
  log.info(`Skills:   ${cfg.skills.join(', ')}`);
  log.info(`Max Tabs: ${cfg.maxTabs}`);
  log.info(`Mode:     ${cfg.headless ? 'headless' : 'headed'}`);
  log.info(`Backend:  ${cfg.backendUrl}`);
  console.log('');

  // Check backend health
  log.info('Checking backend health...');
  const health = await backend.checkHealth();
  log.printHealth(health.ok, health.ollamaOk);
  if (!health.ok) {
    log.error('Backend is not reachable. Start it first: cd backend && npm run start:dev');
    process.exit(1);
  }
  if (!health.ollamaOk) {
    log.warn('Ollama is offline. Bids will fail at the draft stage.');
  }
  console.log('');

  // Launch browser and validate login
  const ctx = await launchBrowser();

  // Start real-time WebSocket listener (background — does not block bidding loops)
  void startWsListener(ctx);

  // Handle graceful shutdown
  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('');
    log.info('Shutting down...');
    stopAll();
    await closeBrowser();
    log.ok('Done');
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
  process.on('unhandledRejection', (err) => {
    if (shuttingDown) return;
    log.error('Unhandled: ' + String(err));
  });

  // Start the scrape-bid loops
  await startAll(ctx);

  // If all loops end (shouldn't happen unless stopped), shut down
  await shutdown();
}

main().catch(e => {
  log.error('Fatal: ' + (e as Error).message);
  console.error(e);
  process.exit(1);
});
