/**
 * A file that is not plain UTF-8 keeps its format on save unless the reader converts it
 * (0.30.3, Ed: ask at every save until it is UTF-8). Until then every save converted it, and a
 * script with a dash in it stopped running in Windows PowerShell.
 *
 * The real app, 3,000-line files: UTF-8 with a BOM, UTF-16 and Windows-1252. The question is
 * answered by TYPOZEN_DISK_PROMPT: No = keep, Yes = convert, Cancel = do not save. The words and
 * buttons of the prompt itself need a look by hand.
 *
 *   RUN_APP_E2E=1 node tests/save-format-app.mjs     (hidden desktop)
 */
import fs from 'fs';
import { launchApp, profileFile, sleep } from './app-harness.mjs';

if (process.env.RUN_APP_E2E !== '1') { console.log('skipped (set RUN_APP_E2E=1)'); process.exit(0); }
const deadline = setTimeout(() => { console.error('  FAIL over budget (120 s)'); process.exit(1); }, 120000);
let passed = 0, failed = 0;
function ok(c, msg) { if (c) { passed++; console.log('  OK   ' + msg); } else { failed++; console.error('  FAIL ' + msg); } }
async function until(fn, ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch (e) { } await sleep(120); }
    return null;
}

// \u00e9 and \u00a3 are the same single byte in Latin-1 and in every Western Windows codepage.
const body = (tag) => ['# ' + tag, ...Array.from({ length: 3000 }, (_, i) => 'echo "row ' + i + ' caf\u00e9 \u00a3"')].join('\r\n') + '\r\n';
const files = [
    { name: 'mark.ps1', what: 'UTF-8 with a BOM', enc: (s) => Buffer.from('\ufeff' + s, 'utf8') },
    { name: 'wide.ps1', what: 'UTF-16', enc: (s) => Buffer.from('\ufeff' + s, 'utf16le') },
    { name: 'old.ps1', what: 'Windows-1252', enc: (s) => Buffer.from(s, 'latin1') },
];
for (const f of files) { f.path = profileFile(f.name); f.text = body(f.name); fs.writeFileSync(f.path, f.enc(f.text)); }
const is = (f, buf) => fs.readFileSync(f.path).equals(buf);

let app = null;
async function show(f) {
    await app.page.evaluate((p) => postMsg('open_file_path:' + p), f.path);
    return until(() => app.page.evaluate((t) => state.mode === 'source' && sourceEditor.value.startsWith('# ' + t), f.name), 10000);
}
async function edit(f, mark) {
    await app.page.evaluate(() => {
        const p = sourceEditor.value.indexOf('row 1500') + 'row 1500'.length;
        sourceEditor.focus(); sourceEditor.setSelectionRange(p, p);
    });
    await app.page.keyboard.type(mark);
    f.text = f.text.replace('row 1500', 'row 1500' + mark);
    await sleep(500);
    await app.page.evaluate(() => postMsg('debug_save'));
}

try {
    console.log('\n=== keep ===');
    app = await launchApp({ settleMs: 6000, env: { TYPOZEN_DISK_PROMPT: 'No' } });
    for (const f of files) {
        ok(await show(f) && await app.page.evaluate(() => sourceEditor.value.includes('caf\u00e9 \u00a3')), f.what + ': opens with its accents');
        await edit(f, 'A');
        ok(await until(() => is(f, f.enc(f.text)), 8000), '  saved in its own format, only the edit changed');
        await edit(f, 'B');
        ok(await until(() => is(f, f.enc(f.text)), 8000), '  and again at the next save');
    }
    await app.close(); app = null;

    console.log('\n=== cancel ===');
    app = await launchApp({ settleMs: 6000, env: { TYPOZEN_DISK_PROMPT: 'Cancel' } });
    const f0 = files[0], before = fs.readFileSync(f0.path), text0 = f0.text;
    await show(f0);
    await edit(f0, 'X');
    await sleep(1500);
    ok(is(f0, before) && await app.page.evaluate(() => getDocumentDirtyFlag() === '1'), 'nothing is written and the edit stays unsaved');
    f0.text = text0;
    await app.close(); app = null;
    fs.rmSync(profileFile('recovery'), { recursive: true, force: true });

    console.log('\n=== convert ===');
    app = await launchApp({ settleMs: 6000, env: { TYPOZEN_DISK_PROMPT: 'Yes' } });
    for (const f of files) {
        await show(f);
        await edit(f, 'C');
        ok(await until(() => is(f, Buffer.from(f.text, 'utf8')), 8000), f.what + ': now plain UTF-8, text the same');
    }
} catch (e) {
    ok(false, 'stopped: ' + (e && e.stack || e));
} finally {
    if (app) await app.close();
    clearTimeout(deadline);
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
