/**
 * The real app, for several groups of checks on one file: opened once, and put back to the top of
 * scrolling Preview between groups. A group on another file, or with other options, opens it again.
 *
 *   import { group, finish } from './app-suite.mjs';
 *   await group('Every page can be reached', { file: 'tests/large-scroll-mixed.md' }, async ({ app, ok, info }) => { ... });
 *   await finish();
 *
 *   RUN_APP_E2E=1 node tests/page-turns-app.mjs "backward"     only the groups with that in their name
 */
import { launchApp } from './app-harness.mjs';
import { settledApp } from './settle.mjs';

const only = (process.argv[2] || '').toLowerCase();
let app = null, openWith = '', passed = 0, failed = 0;

export function ok(good, msg, got) {
    if (good) { passed++; console.log('  OK   ' + msg); return; }
    failed++;
    console.error('  FAIL ' + msg + (got === undefined ? '' : '   got ' + JSON.stringify(got)));
}
export const info = (msg) => console.log('  ..   ' + msg);

export async function group(name, opts, checks) {
    if (only && !name.toLowerCase().includes(only)) return;
    console.log('\n######## ' + name);
    try {
        const same = JSON.stringify(opts) === openWith;
        if (!same) {
            if (app) await app.close();
            app = null;
            app = await launchApp({ settleMs: 8000, ...opts });
            openWith = JSON.stringify(opts);
        } else {
            await app.eval(() => { exitSearchMode(); handleCommand('view_set:mode:preview'); handleCommand('view_set:layout:scroll'); });
            await settledApp(app, 15000);
            await app.eval(() => goToModelBlock(0));
        }
        await settledApp(app, 15000);
        await checks({ app, ok, info });
    } catch (e) {
        ok(false, name + ' stopped: ' + (e && e.stack || e));
        if (app) await app.close().catch(() => { });    // what state it is in is not known
        app = null; openWith = '';
    }
}

export async function finish() {
    if (app) await app.close();
    if (!passed && !failed) { failed++; console.error('  FAIL nothing ran: no group is named "' + only + '"'); }
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
}
