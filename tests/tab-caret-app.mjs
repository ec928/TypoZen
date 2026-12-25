/**
 * Each tab keeps its caret. Click in a line, open another document, come back, type: the letter
 * goes where the caret was, and nothing else in the file changes. Until 0.33.6 it went to the
 * line at the top of the view, or to where the caret had been in the other document.
 * In Pages and scrolling Preview of a long document, a short one, and code in Source; after a
 * pause, at once (the view is put back over a second), and with the caret scrolled away.
 *
 *   RUN_APP_E2E=1 node tests/tab-caret-app.mjs     (~55 s, hidden desktop)
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { launchApp, profileFile, sleep } from './app-harness.mjs';
import { settledApp } from './settle.mjs';

if (process.env.RUN_APP_E2E !== '1') { console.log('skipped (set RUN_APP_E2E=1)'); process.exit(0); }
const killer = setTimeout(() => { console.log('BUDGET HIT'); process.exit(3); }, 150000);
const here = path.dirname(fileURLToPath(import.meta.url));
const DOC = {
    Large: fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n'),
    Small: '# Small\n\n' + Array.from({ length: 60 }, (_, i) => 'Small paragraph ' + i + ' with **bold** words in it.\n').join('\n') + '\n',
    Other: '# Other\n\nOther text here.\n',
    Code: Array.from({ length: 300 }, (_, i) => 'const v' + i + ' = ' + i + ';').join('\n') + '\n'
};
const LINE = { Large: 'Line 2323', Small: 'Small paragraph 3 ', Other: 'Other text', Code: 'const v30 =' };
const FILE = {};
for (const k in DOC) { FILE[k] = profileFile('caret-' + k + (k === 'Code' ? '.js' : '.md')); fs.writeFileSync(FILE[k], DOC[k]); }

let passed = 0, failed = 0;
const app = await launchApp({ file: FILE.Large, settleMs: 6000 });
const p = app.page, kb = p.keyboard;
const text = () => p.evaluate(() => getMarkdownContent(false));
const open = async (k) => {
    await p.evaluate(f => postMsg('open_file_path:' + f), FILE[k]);
    await p.waitForFunction(m => !window._isFetching && getMarkdownContent(false).includes(m), { timeout: 8000, polling: 50 }, LINE[k]);
};
const view = async (...cmds) => { for (const c of cmds) { await p.evaluate(x => handleCommand(x), c); await settledApp(app, 6000); } };

async function run(name, k, waitMs, wheel) {
    const line = LINE[k];
    await open(k); await sleep(1300);
    const was = (await text()).split('\n');
    if (await p.evaluate(() => state.mode === 'source')) {
        await p.evaluate(s => { const i = sourceEditor.value.indexOf(s) + 8; sourceEditor.focus(); sourceEditor.setSelectionRange(i, i); }, line);
    } else {
        await p.evaluate(s => goToModelBlock(DocumentModel.blocks.findIndex(b => b.raw.includes(s))), line);
        await settledApp(app, 5000); await sleep(300);
        const at = await p.evaluate(s => {
            const t = document.createTreeWalker(elementForModelIndex(DocumentModel.blocks.findIndex(b => b.raw.includes(s))), 4).nextNode();
            const r = document.createRange(); r.setStart(t, 8); r.setEnd(t, 8);
            const b = r.getBoundingClientRect(); return [b.left + 1, b.top + b.height / 2];
        }, line);
        await p.mouse.click(at[0], at[1]);
    }
    await sleep(200);
    if (wheel) { await p.mouse.move(600, 400); for (let i = 0; i < wheel; i++) await p.mouse.wheel({ deltaY: 500 }); await sleep(500); }
    // The other document gets a caret of its own.
    await open('Other'); await sleep(400); await kb.press('End');
    await open(k); await sleep(waitMs);
    await kb.type('Z'); await sleep(1400); await kb.type('Y'); await sleep(200);
    const now = (await text()).split('\n');
    const diff = now.filter((l, i) => l !== was[i]);
    const w = was.find(l => l.includes(line));
    const ok = now.length === was.length && diff.length === 1 && diff[0] === w.slice(0, 8) + 'ZY' + w.slice(8);
    if (ok) passed++; else failed++;
    console.log((ok ? '  OK   ' : '  FAIL ') + name + (ok ? '' : ' -- ' + diff.slice(0, 3).map(l => l.slice(0, 60)).join(' / ')));
    await p.keyboard.press('Backspace'); await p.keyboard.press('Backspace'); await sleep(200);
    await kb.down('Control'); await kb.press('s'); await kb.up('Control'); await sleep(600);
}
try {
    await view('view_set:columns:2', 'view_set:scroll:pagination');
    await run('two pages, long document', 'Large', 1500);
    await run('two pages, typed at once', 'Large', 30);
    await run('two pages, caret scrolled away', 'Large', 1500, 40);
    await run('a short document', 'Small', 1500);
    await run('code in Source', 'Code', 1500);
    await run('code in Source, typed at once', 'Code', 30);
    await open('Large'); await sleep(1300);
    await view('view_set:columns:1', 'view_set:scroll:scroll');
    await run('scrolling, long document', 'Large', 1500);
    await run('scrolling, typed at once', 'Large', 30);
    await run('scrolling, caret scrolled away', 'Large', 1500, 40);
} catch (e) { failed++; console.error('  FAIL ' + e.message.split('\n')[0]); }
finally { await app.close(); clearTimeout(killer); }
console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
