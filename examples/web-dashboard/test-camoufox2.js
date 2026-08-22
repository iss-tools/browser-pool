import { BrowserPool } from '@iss-ai/browser-pool';
async function run() {
  const pool = new BrowserPool({
    browserType: 'camoufox',
    maxWorkers: 1,
    launchOptions: { headless: true },
  });
  await pool.init();
  await pool.destroy();
  console.log('Camoufox OK');
}
run().catch(e => {
  console.error(e);
  process.exit(1);
});
