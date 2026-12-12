// ============================================================
// Blade X — Robrun Manager · module entrypoint
// ============================================================
import { initRobrunDatabase } from './database.js';
import { initRobrunFeatureDatabase } from './featuresDatabase.js';

export async function initRobrun(): Promise<void> {
  await initRobrunDatabase();
  await initRobrunFeatureDatabase();
  console.log('[Blade X] ✅ Robrun Manager tables ready');
}

export { registerRobrun } from './interactions.js';
export { registerRobrunRoutes } from './dashboard.js';
export { stopRobrunScheduler } from './manager.js';
