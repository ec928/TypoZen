/**
 * Tabs, used the ordinary way: open three documents, move between them with Ctrl+Tab and
 * Ctrl+Shift+Tab, edit one and come back to the edit, open one that is already open, close
 * one with Ctrl+W.
 *
 * What the host holds is read from its own record of the open tabs (tabs_session.txt in
 * the test profile: count, active, one path per tab); what is on screen is the page's
 * text. Files are opened the way File > Open and a double-click hand them over
 * (open_file_path:); the keys are pressed. Closing a tab with unsaved changes asks in a
 * Windows dialog and is not covered here.
 *
 *   RUN_APP_E2E=1 node tests/tabs-app.mjs     (~20 s, hidden desktop)
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { launchApp, profileFile, sleep } from './app-harness.mjs';

if (process.env.RUN_APP_E2E !== '1') { console.log('skipped (set RUN_APP_E2E=1)'); process.exit(0); }
const killer = setTimeout(() => { console.log('BUDGET HIT'); process.exit(3); }, 120000);

let passed = 0, failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log('  OK   ' + msg); }
    else { failed++; console.error('  FAIL ' + msg); }
}

const here = path.dirname(fileURLToPath(import.meta.url));
const docs = { A: 'Alpha document text.', B: 'Bravo document text.', C: 'Charlie document text.', D: 'Delta document text.' };
const file = {};
for (const k of Object.keys(docs)) { file[k] = profileFile('tab-' + k + '.md'); fs.writeFileSync(file[k], '# ' + k + '\n\n' + docs[k] + '\n', 'utf8'); }
const SESSION = profileFile('tabs_session.txt');

/** The host's record of its tabs. */
function session() {
    let s = '';
    try { s = fs.readFileSync(SESSION, 'utf8'); } catch (e) { return null; }
    const get = (k) => { const m = s.match(new RegExp('^' + k + '=(.*)$', 'm')); return m ? m[1].trim() : null; };
    const paths = [...s.matchAll(/^path=(.*)$/gm)].map(m => m[1].trim().toLowerCase());
    const dirty = [...s.matchAll(/^dirty=(.*)$/gm)].map(m => m[1].trim());
    return { count: +get('count'), active: +get('active'), paths, dirty };
}
const wait = async (fn, ms) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(150); } return v; };
let app;
const shown = () => app.eval(() => document.getElementById('editor').innerText);
const showing = (k) => wait(async () => (await shown()).includes(docs[k]), 8000);
const idx = (s, k) => s ? s.paths.indexOf(file[k].toLowerCase()) : -1;
async function chord(keys) {
    await app.eval(() => { const ed = document.getElementById('editor'); ed.focus({ preventScroll: true }); });
    for (const k of keys.slice(0, -1)) await app.page.keyboard.down(k);
    await app.page.keyboard.press(keys[keys.length - 1]);
    for (const k of keys.slice(0, -1).reverse()) await app.page.keyboard.up(k);
}

try {
    app = await launchApp({ file: file.A, settleMs: 6000 });
    console.log('=== open three documents ===');
    for (const k of ['B', 'C']) {
        await app.eval((p) => postMsg('open_file_path:' + p), file[k]);
        assert(await showing(k), 'opening ' + k + ' shows it');
    }
    let s = await wait(() => { const v = session(); return v && v.count === 3 ? v : null; }, 6000);
    assert(s && s.count === 3 && idx(s, 'A') >= 0 && idx(s, 'B') >= 0 && idx(s, 'C') >= 0, 'the host has three tabs, one per document', s);
    assert(s && s.active === idx(s, 'C'), 'and the last one opened is active');

    console.log('\n=== move between them with the keyboard ===');
    await chord(['Control', 'Shift', 'Tab']);
    assert(await showing('B'), 'Ctrl+Shift+Tab goes back to B');
    await chord(['Control', 'Tab']);
    assert(await showing('C'), 'Ctrl+Tab goes forward to C');

    console.log('\n=== an unsaved edit survives switching away ===');
    await chord(['Control', 'Shift', 'Tab']);
    await showing('B');
    const pt = await app.eval(() => {
        const tw = document.createTreeWalker(document.getElementById('editor'), NodeFilter.SHOW_TEXT);
        let t; while ((t = tw.nextNode()) && t.nodeValue.indexOf('Bravo document text.') < 0) {}
        const r = document.createRange(); r.setStart(t, t.nodeValue.length); r.setEnd(t, t.nodeValue.length);
        const b = r.getBoundingClientRect(); return { x: b.left - 1, y: b.top + b.height / 2 };
    });
    await app.page.mouse.click(pt.x, pt.y);
    await app.page.keyboard.type(' Edited here.');
    await sleep(800);
    await chord(['Control', 'Tab']);
    assert(await showing('C'), 'switching away shows C');
    await chord(['Control', 'Shift', 'Tab']);
    assert(await wait(async () => (await shown()).includes('Bravo document text. Edited here.'), 8000), 'and coming back to B, the edit is still there');
    assert(fs.readFileSync(file.B, 'utf8').indexOf('Edited here.') < 0, 'without having been saved to the file');
    s = await wait(() => { const v = session(); return v && v.dirty[idx(v, 'B')] === '1' ? v : null; }, 6000);
    assert(s && s.dirty[idx(s, 'B')] === '1', 'the host marks B as having unsaved changes');

    console.log('\n=== opening a document that is already open ===');
    await app.eval((p) => postMsg('open_file_path:' + p), file.A);
    assert(await showing('A'), 'shows A');
    s = await wait(() => { const v = session(); return v && v.active === idx(v, 'A') ? v : null; }, 6000);
    assert(s && s.count === 3 && s.active === idx(s, 'A'), 'by switching to its tab, not opening a second one', s);

    console.log('\n=== more tabs than fit: the arrows ===');
    const bar = async (what) => {
        await app.page.evaluate((w) => { window.__tzMenu = null; postMsg('debug_menu:' + w); }, what);
        return (await wait(() => app.page.evaluate(() => window.__tzMenu), 5000)).tabRow;
    };
    const more = [1, 2, 3, 4, 5].map(n => { const f = profileFile('a-long-tab-name-' + n + '.md'); fs.writeFileSync(f, 'Extra ' + n + '\n', 'utf8'); return f; });
    for (const f of more) { await app.eval((p) => postMsg('open_file_path:' + p), f); await sleep(500); }
    await bar('bar_width:1300'); await sleep(300);
    let t = await bar('bar_state');
    assert(t.left === 'Collapsed' && t.right === 'Collapsed' && t.gap === 0, 'eight tabs that fit: no arrows, no gap ' + JSON.stringify(t));
    await bar('bar_width:700'); await sleep(300);
    await app.eval((p) => postMsg('open_file_path:' + p), file.A); await showing('A'); await sleep(300);
    t = await bar('bar_state');
    assert(t.offset === 0 && t.left === 'Collapsed' && t.right === 'Visible' && t.gap === 0, 'too many, at the first: no gap before it, an arrow after ' + JSON.stringify(t));
    await app.eval((p) => postMsg('open_file_path:' + p), more[4]); await sleep(700);
    t = await bar('bar_state');
    assert(t.offset > 0 && t.left === 'Visible' && t.activeFrom >= 0 && t.activeTo <= t.view, 'at the last: all of it in view, an arrow before ' + JSON.stringify(t));
    for (let n = 0; n < 8 && t.offset > 0; n++) t = await bar('bar_tabs:Left');
    await sleep(100); t = await bar('bar_state');
    assert(t.offset === 0 && t.left === 'Collapsed' && t.gap === 0, 'clicked back to the start: the arrow and its room go ' + JSON.stringify(t));
    assert(t.nameRoom >= t.nameNeeds && t.othersRoom < 100, 'the name of the tab you are in is whole, the others share what is left ' + JSON.stringify(t));
    await bar('bar_width:1300'); await sleep(400); t = await bar('bar_state');
    assert(t.left === 'Collapsed' && t.right === 'Collapsed' && t.offset === 0, 'wide again, they fit: the arrows go ' + JSON.stringify(t));
    await app.eval((p) => postMsg('open_file_path:' + p), more[0]); await sleep(300); await bar('bar_tabs:Middle');
    s = await wait(() => { const v = session(); return v && v.count === 7 ? v : null; }, 6000);
    assert(s && !s.paths.includes(more[0].toLowerCase()), 'a middle-click closes a tab', s);
    for (const f of more.slice(1)) { await app.eval((p) => postMsg('open_file_path:' + p), f); await sleep(300); await chord(['Control', 'w']); await sleep(300); }

    console.log('\n=== close a tab with Ctrl+W ===');
    await app.eval((p) => postMsg('open_file_path:' + p), file.C);
    await showing('C');
    await chord(['Control', 'w']);
    s = await wait(() => { const v = session(); return v && v.count === 2 ? v : null; }, 6000);
    assert(s && s.count === 2 && idx(s, 'C') < 0 && idx(s, 'A') >= 0 && idx(s, 'B') >= 0, 'C is closed; A and B stay', s);
    assert(!(await shown()).includes(docs.C), 'and C is no longer on screen');

    console.log('\n=== follow a link to another file ===');
    await app.eval((p) => postMsg('open_doc:' + encodeURIComponent(p + '#part')), path.basename(file.C));
    assert(await showing('C'), 'a link in a document opens the file beside it');
    await app.close();

    console.log('\n=== a new document: two columns kept from the last time, then a book, then back ===');
    fs.writeFileSync(profileFile('window_state.json'), JSON.stringify({ state: 'Normal', isTwoCol: true, w1: 900, h1: 800, l1: 10, t1: 10, w2: 1300, h2: 800, l2: 10, t2: 10 }));
    app = await launchApp({ file: file.D, settleMs: 6000 });
    const two = () => wait(() => app.eval(() => document.getElementById('editor').classList.contains('two-col-layout')), 5000);
    assert(await two(), 'the document opens in two columns');
    await app.eval((p) => postMsg('open_file_path:' + p), path.join(here, 'alices-adventures-in-wonderland3.epub'));
    assert(await wait(() => app.eval(() => document.getElementById('editor').classList.contains('book-mode')), 8000), 'the book opens');
    await app.eval((p) => postMsg('open_file_path:' + p), file.D);
    assert(await showing('D') && await two(), 'and the document comes back in two columns');

    console.log('\n=== each tab has its own layout ===');
    const layout = () => app.eval(() => { const v = currentViewState(); return v.columns + ' ' + v.scroll; });
    const tab = async (name, want) => { await app.eval((p) => postMsg('open_file_path:' + p), file[name]); return await showing(name) && !!await wait(async () => await layout() === want, 3000); };
    for (const [name, item] of [['B', 'mLayoutPage'], ['C', 'mLayoutScroll']]) {
        await app.eval((p) => postMsg('open_file_path:' + p), file[name]); await showing(name);
        await app.eval((n) => postMsg('debug_menu:click:' + n), item); await sleep(500);
    }
    assert(await tab('B', '1 pagination'), 'one page ' + await layout());
    assert(await tab('D', '2 pagination'), 'two pages ' + await layout());
    assert(await tab('C', '1 scroll'), 'scrolling ' + await layout());
    assert(await tab('D', '2 pagination'), 'and back ' + await layout());

    console.log('\n=== the caret: at the start, after a book, and after closing TypoZen ===');
    const caret = () => app.eval(() => { const s = getSelection(), b = s.anchorNode && getAncestorBlock(s.anchorNode); return { line: b ? b.textContent : '', off: s.anchorOffset, keys: document.activeElement === document.getElementById('editor') }; });
    const at = (line, off) => wait(async () => { const c = await caret(); return c.keys && c.line.startsWith(line) && c.off === off && c; }, 6000);
    assert(await at('D', 0), 'after the book: in the first line, and the keyboard with it ' + JSON.stringify(await caret()));
    // Nothing unsaved left: closing asks about it, and it comes back in front.
    await app.eval((p) => postMsg('open_file_path:' + p), file.B); await showing('B');
    await chord(['Control', 's']); await sleep(1200);
    const long = Array.from({ length: 400 }, (_, i) => 'Paragraph ' + i + ' of a longer document.').join('\n\n') + '\n';
    const far = [1, 2].map(n => { const f = profileFile('far-' + n + '.md'); fs.writeFileSync(f, '# Far ' + n + '\n\n' + long, 'utf8'); return f; });
    const put = (line, off) => app.eval((l, o) => { const i = DocumentModel.blocks.findIndex(b => b.raw.startsWith(l)); placeCaret({ line: i, offset: o }); }, line, off);
    for (const [i, line] of [[0, 'Paragraph 200 '], [1, 'Paragraph 300 ']]) {
        await app.eval((p) => postMsg('open_file_path:' + p), far[i]); await sleep(1500);
        assert(await at('Far ' + (i + 1), 0), 'a document just opened: in its first line ' + JSON.stringify(await caret()));
        await put(line, 5); await sleep(700);
    }
    assert(await app.closeGracefully(12000), "TypoZen closes");       // close() kills it, and saves nothing
    app = await launchApp({ settleMs: 6000 });
    assert(await at('Paragraph 300 ', 5), 'started again: the tab on screen has its caret where it was ' + JSON.stringify(await caret()));
    assert(await app.eval(() => viewCaretIsShown()), 'and it is on screen');
    await app.eval((p) => postMsg('open_file_path:' + p), far[0]); await sleep(1500);
    assert(await at('Paragraph 200 ', 5), 'and so has the other tab ' + JSON.stringify(await caret()));
    assert(await tab('B', '1 pagination') && await tab('C', '1 scroll') && await tab('D', '2 pagination'), 'and every tab its layout ' + await layout());
    await app.eval((p) => postMsg('open_file_path:' + p), far[0]); await sleep(1500);
    await app.page.keyboard.type('Q'); await sleep(400);
    assert(/^ParagQraph 200 /m.test(await app.eval(() => getMarkdownContent(false))), 'typing goes there');
    await chord(['Control', 'z']); await sleep(900);
} catch (e) {
    failed++; console.error('  FAIL ' + e.message.split('\n')[0]);
} finally {
    if (app) await app.close();
    clearTimeout(killer);
}
console.log('\npassed=' + passed + ' failed=' + failed);
if (failed) { console.log('\nTABS APP FAILED'); process.exit(1); }
console.log('\nTABS APP PASSED');
process.exit(0);
