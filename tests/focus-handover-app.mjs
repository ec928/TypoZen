/**
 * Going from another kind of view to a document leaves the keyboard on the document: what is typed
 * next, with no click, goes in. Until 0.33.0 it went nowhere, every time, out of a web page's
 * Reader (the page had the focus, on nothing) and out of a PDF or an image (nothing had it):
 * hiding a view that has the focus makes Windows pass it on as Tab would. And the Edit menu acts on
 * the page on screen: up to 0.33.8 Copy on a PDF asked the document behind it. Hidden desktop.
 *
 *   RUN_APP_E2E=1 node tests/focus-handover-app.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { launchApp, profileFile } from './app-harness.mjs';
import { sleep } from './settle.mjs';

if (process.env.RUN_APP_E2E !== '1') { console.log('skip: RUN_APP_E2E=1 to run'); process.exit(0); }
const here = path.dirname(fileURLToPath(import.meta.url));
const deadline = setTimeout(() => { console.error('  FAIL over budget (90 s)'); process.exit(1); }, 90000);
let passed = 0, failed = 0;
const ok = (c, m, d) => { if (c) { passed++; console.log('  OK   ' + m); } else { failed++; console.error('  FAIL ' + m + '  ' + JSON.stringify(d === undefined ? null : d)); } };

const web = profileFile('page.html'), doc = profileFile('doc.md');
fs.writeFileSync(web, '<!DOCTYPE html>\n<html><body>\n' + '<p>A paragraph of the page</p>\n'.repeat(400) + '</body></html>\n');
fs.writeFileSync(doc, '# Document\n\nIts text.\n');
const PDF = path.join(here, 'pdf-sample.pdf'), IMG = path.join(here, 'native-sample.png');

let app = null;
try {
    app = await launchApp({ file: doc, settleMs: 5000 });
    const ed = app.page;
    const open = async (p, ms) => { await ed.evaluate((a) => postMsg('open_file_path:' + a), p); await sleep(ms || 1000); };
    const press = async (item, ms) => { await ed.evaluate((a) => postMsg('debug_menu:click:' + a), item); await sleep(ms || 1000); };
    const at = () => ed.evaluate(() => {
        const a = document.activeElement, src = state.mode === 'source';
        return { window: document.hasFocus(), on: (a.id || a.className || a.tagName).toString().slice(0, 30),
            right: document.hasFocus() && !!(src ? a.closest('.cm-content') : a.closest('#editor')) };
    });
    const typed = async (what, letter) => {
        const where = await at();
        ok(where.right, what + ': the keyboard is on the text', where);
        const count = () => ed.evaluate((c) => (state.mode === 'source' ? sourceEditor.value : getMarkdownContent(false)).split(c).length - 1, letter);
        const before = await count();
        await ed.keyboard.type(letter);
        await sleep(300);
        ok(await count() === before + 1, what + ': and a letter typed goes in', [before, await count()]);
    };

    for (const round of [1, 2]) {
        await open(PDF, 1800); await open(doc); await typed('PDF to document, ' + round, 'Q');
        await open(IMG, 1500); await open(doc); await typed('image to document, ' + round, 'Q');
        await open(web, 1500); await open(doc); await typed('web page to document, ' + round, 'Q');
        await press('mLibrary', 1500); await press('mLibrary'); await typed('Library to document, ' + round, 'Q');
        await ed.evaluate(() => postMsg('save_shortcut')); await sleep(500);
    }
    // The Edit menu acts on the PDF while one is on screen, not on the document behind it.
    await open(PDF, 1800);
    const pdf = await app.surface();
    ok(pdf !== ed, 'the PDF has a page of its own');
    for (const p of [ed, pdf]) await p.evaluate(() => { window.__asked = 0; window.tzMenuCopyOrCut = () => { window.__asked++; return { text: '', html: '' }; }; });
    await press('mCopy', 600);
    const asked = [await ed.evaluate(() => window.__asked), await pdf.evaluate(() => window.__asked)];
    ok(asked[0] === 0 && asked[1] === 1, 'Edit > Copy asks the PDF for its words', asked);
    await press('mFind', 600);
    const find = await pdf.evaluate(() => [document.hasFocus(), document.activeElement && document.activeElement.id]);
    ok(find[0] && find[1] === 'findInput', 'Edit > Find on a PDF: the keyboard is in its box', find);
    await open(doc);
    for (const round of [1, 2, 3]) {
        await open(web, 1200); await press('mViewReader');
        await press('mViewSource'); await typed('web page, Reader to Source, ' + round, 'Z');
        await ed.evaluate(() => postMsg('debug_save')); await sleep(600);
    }
} catch (e) {
    ok(false, 'stopped: ' + (e && e.stack || e));
} finally {
    if (app) await app.close();
    clearTimeout(deadline);
}
console.log('\npassed=' + passed + ' failed=' + failed);
console.log(failed ? 'FOCUS HANDOVER FAILED' : 'FOCUS HANDOVER PASSED');
process.exit(failed ? 1 : 0);
