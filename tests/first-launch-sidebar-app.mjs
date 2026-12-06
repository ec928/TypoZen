/**
 * A new install opens with the sidebar closed, and the sidebar button / Alt+\ still opens it
 * (2026-12-06). It opened as a third of the window over a blank Untitled page saying "No
 * headings yet". The throwaway profile is a new install every run.
 *
 *   RUN_APP_E2E=1 node tests/first-launch-sidebar-app.mjs
 */
import { launchApp } from './app-harness.mjs';
import { settledApp, sleep } from './settle.mjs';

if (process.env.RUN_APP_E2E !== '1') { console.log('skip: RUN_APP_E2E=1 to run'); process.exit(0); }
const hardStop = setTimeout(() => { console.error('over the 45 s budget'); process.exit(2); }, 45000);
let passed = 0, failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log('  OK   ' + msg); }
    else { failed++; console.error('  FAIL ' + msg); }
}
const collapsed = (app) => app.eval(() => document.getElementById('sidebar').classList.contains('collapsed'));

let app;
try {
    app = await launchApp();
    await settledApp(app, 8000);
    await sleep(300);   // restore_prefs
    assert(await collapsed(app), 'a new install starts with the sidebar closed');
    await app.eval(() => handleCommand('toggle_sidebar'));
    await sleep(200);
    assert(!(await collapsed(app)), 'the sidebar command opens it');
} catch (e) {
    failed++;
    console.error('stopped: ' + (e && e.stack || e));
} finally {
    if (app) await app.close().catch(() => { });
    clearTimeout(hardStop);
}
console.log('\npassed=' + passed + ' failed=' + failed);
console.log(failed ? 'FIRST LAUNCH SIDEBAR FAILED' : 'FIRST LAUNCH SIDEBAR PASSED');
process.exit(failed ? 1 : 0);
