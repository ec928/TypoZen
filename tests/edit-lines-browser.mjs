/**
 * Joining, splitting and typing on lines, and their undo (page-suite.mjs).
 */
import fs from 'fs';
import path from 'path';
import { group, finish, here, sleep } from './page-suite.mjs';
import { LARGE } from './large-pad.mjs';
import { settled } from './settle.mjs';
import { setLayout, LAYOUTS } from './layouts.mjs';

// Delete at the end of a long file's last line, and Backspace at the start of its first, change
// nothing.
//
// Scrolling Preview mounts a window of a long file (2,000 lines or more), with a .virt-spacer
// element after the last line. The last line has nothing to pull up, so the key went to the
// browser, whose own Delete merged in a space from the spacer: "KEEP-2999" was saved as
// "KEEP-2999 " (0.17.1). Each case clicks the line and presses the key.
group('At the ends of a long file', { width: 1280 }, async ({ page, ok: check }) => {
    const N = 3000;
    const LINES = [];
    for (let i = 0; i < N; i++) LINES.push('KEEP-' + String(i).padStart(4, '0'));
    for (const [name, line, key, side] of [['Delete at the end of the last line', N - 1, 'Delete', 'end'],
                                            ['Backspace at the start of the first line', 0, 'Backspace', 'start']]) {
        await page.evaluate(md => loadMarkdownContent(md), LINES.join('\n'));
        await settled(page);
        await setLayout(page, 'scroll');
        await settled(page);
        await page.evaluate(i => goToModelBlock(i), line);
        await settled(page);
        const pt = await page.evaluate((i, s) => {
            const el = editor.querySelector('.block[data-model-index="' + i + '"]');
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { x: s === 'end' ? r.right - 2 : r.left + 2, y: r.top + r.height / 2, virt: DocumentModel.virtEnabled };
        }, line, side);
        if (!pt) { check(false, name, 'line ' + line + ' is not mounted'); continue; }
        check(pt.virt, name + ': the file is windowed (the case this is about)');
        await page.mouse.click(pt.x, pt.y);
        await page.keyboard.press(side === 'end' ? 'End' : 'Home');
        await page.keyboard.press(key);
        await settled(page);
        const saved = await page.evaluate(() => getMarkdownContent(false));
        check(saved === LINES.join('\n'), name + ' leaves the file exactly as it was',
            saved === LINES.join('\n') ? '' : 'ends ' + JSON.stringify(saved.slice(-14)) + ', starts ' + JSON.stringify(saved.slice(0, 14)) + ', length ' + saved.length);
    }
});

// Backspace at the start of a later page, and Delete at the end of one, must join
// the line that is off screen. The page only holds part of the file, so the
// neighbouring line is not the previous element in the DOM.
group('Joining lines in pages', { width: 1280 }, async ({ page, ok: assert }) => {
    const N = 900;
    const lines = [];
    for (let i = 0; i < N; i++) lines.push('KEEP-' + String(i).padStart(4, '0'));
    const doc = lines.join('\n');

    const info = (msg) => console.log('  ..   ' + msg);

    async function show(page, bi) {
        await page.evaluate(md => loadMarkdownContent(md), doc);
        await settled(page);
        await setLayout(page, 'pages');
        await settled(page);
        await page.evaluate(i => goToModelBlock(i), bi);
        await settled(page);
    }

    async function keyOn(page, bi, offset, key) {
        return page.evaluate((i, off, k) => {
            const el = editor.querySelector('.block[data-model-index="' + i + '"]');
            if (!el) return { err: 'not mounted ' + i };
            const sib = k === 'Backspace' ? el.previousElementSibling : el.nextElementSibling;
            const sibBlock = !!(sib && sib.classList && sib.classList.contains('block'));
            focusBlock(el, off < 0 ? (el.innerText || '').length : off);
            editor.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
            return { sibBlock: sibBlock, mounted: PageChunks.mounted };
        }, bi, offset, key);
    }
    info('first line of the file');
    await show(page, 0);
    const top = await keyOn(page, 0, 0, 'Backspace');
    await settled(page);
    const topAfter = await page.evaluate(() => ({
        n: DocumentModel.blocks.length,
        first: DocumentModel.blocks[0].raw
    }));
    info('top ' + JSON.stringify(top) + ' -> ' + JSON.stringify(topAfter));
    assert(top && top.sibBlock === false, 'line 1 has no previous line on the page');
    assert(topAfter.n === N && topAfter.first === 'KEEP-0000',
        'Backspace on line 1 leaves the file alone');

    info('Backspace at the start of a later page');
    await show(page, 400);
    const boundary = await keyOn(page, 400, 0, 'Backspace');
    await settled(page);
    const joined = await page.evaluate(() => {
        const b = DocumentModel.blocks;
        const shown = editor.querySelector('.block[data-model-index="399"]');
        return {
            n: b.length,
            at0: b[0].raw,
            at398: b[398].raw,
            at399: b[399].raw,
            at400: b[400].raw,
            shown: shown ? shown.getAttribute('data-raw') : null
        };
    });
    info('boundary ' + JSON.stringify(boundary));
    info('joined ' + JSON.stringify(joined));
    assert(boundary && boundary.sibBlock === false, 'the line above the page is not in the page');
    assert(joined.at399 === 'KEEP-0399KEEP-0400',
        'Backspace joins the line onto the one above (' + JSON.stringify(joined.at399) + ')');
    assert(joined.at400 === 'KEEP-0401',
        'the following line moves up (' + JSON.stringify(joined.at400) + ')');
    assert(joined.at0 === 'KEEP-0000' && joined.n === N - 1,
        'the rest of the file stays (' + joined.n + ', ' + JSON.stringify(joined.at0) + ')');
    assert(joined.shown === 'KEEP-0399KEEP-0400',
        'the joined line is the one on screen');

    info('Backspace in the middle of a page');
    await show(page, 450);
    const mid = await keyOn(page, 450, 0, 'Backspace');
    await settled(page);
    const midAfter = await page.evaluate(() => ({
        at449: DocumentModel.blocks[449].raw,
        at450: DocumentModel.blocks[450].raw,
        n: DocumentModel.blocks.length
    }));
    info('mid ' + JSON.stringify(mid) + ' -> ' + JSON.stringify(midAfter));
    assert(mid && mid.sibBlock === true, 'the previous line is on the page');
    assert(midAfter.at449 === 'KEEP-0449KEEP-0450' && midAfter.at450 === 'KEEP-0451'
        && midAfter.n === N - 1,
        'Backspace still joins two lines that are both on screen (' + JSON.stringify(midAfter.at449) + ')');

    info('Delete at the end of a page');
    await show(page, 799);
    const del = await keyOn(page, 799, -1, 'Delete');
    await settled(page);
    const delAfter = await page.evaluate(() => ({
        at799: DocumentModel.blocks[799].raw,
        at800: DocumentModel.blocks[800].raw,
        at0: DocumentModel.blocks[0].raw,
        n: DocumentModel.blocks.length
    }));
    info('delete ' + JSON.stringify(del));
    info('delete after ' + JSON.stringify(delAfter));
    assert(del && del.sibBlock === false, 'the next line is not on the page');
    assert(delAfter.at799 === 'KEEP-0799KEEP-0800',
        'Delete pulls the next line up (' + JSON.stringify(delAfter.at799) + ')');
    assert(delAfter.at800 === 'KEEP-0801' && delAfter.at0 === 'KEEP-0000' && delAfter.n === N - 1,
        'the rest of the file stays (' + delAfter.n + ')');
});

// Typing over a selection undoes in one step, whether it spans one line or several
// (2026-11-22).
//
// Over a selection across lines in Preview, the first letter replaced the selection as one
// undo step and the rest of the word became a second, so Ctrl+Z left the first letter
// where the selection had been and only a second Ctrl+Z brought the lines back. One line,
// and Source either way, always took one step. Found by a sweep of real long files.
//
// And undo goes back one stretch of typing at a time, to the file as it was opened, or to blank
// for a new one: typing in Preview was once one step however long it went on, and the first
// character of a new document could never be undone.
group('Undo', { pad: true, height: 800, host: true }, async ({ page, same, quiet, doc, ctrl }) => {
    const DOC = 'First line here\nSecond line here\nThird line here';
    for (const mode of ['wysiwyg', 'source']) for (const span of ['one line', 'two lines']) {
        await page.evaluate((m, d) => { setSourceDocExt('md'); handleCommand('view_set:mode:' + m); loadMarkdownContent(d); HistoryManager.resetToCurrent(); }, mode, DOC);
        await quiet();
        if (mode === 'source') await page.evaluate(() => { sourceEditor.focus(); sourceEditor.setSelectionRange(6, 6); });
        else {
            const r = await page.evaluate(() => { const b = document.querySelector('#editor .block[data-model-index="0"]').getBoundingClientRect(); return { x: b.left + 3, y: b.top + b.height / 2 }; });
            await page.mouse.click(r.x, r.y); await page.keyboard.press('Home');
            for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
        }
        await page.keyboard.down('Shift');
        if (span === 'one line') { for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight'); } else await page.keyboard.press('ArrowDown');
        await page.keyboard.up('Shift');
        await page.keyboard.type('Qzx'); await quiet();
        const after = await doc();
        const label = (mode === 'source' ? 'Source' : 'Preview') + ', ' + span;
        same(label + ': the word replaced the selection', after.split('\n')[0], span === 'one line' ? 'First Qzx here' : 'First Qzxnd line here');
        await ctrl('KeyZ'); await quiet();
        same(label + ': one Ctrl+Z gives the text back', await doc(), DOC);
        await ctrl('KeyY'); await quiet();
        same(label + ': and Ctrl+Y the whole word', await doc(), after);
    }
    for (const start of [DOC, '']) {
        await page.evaluate((d) => { handleCommand('view_set:mode:wysiwyg'); loadMarkdownContent(d, { replaceBook: true }); HistoryManager.resetToCurrent(); }, start);
        await quiet();
        await page.evaluate(() => { const b = editor.querySelector('.block'); focusBlock(b, (b.innerText || '').length); });
        const seen = [await doc()];
        for (const word of [' one', ' two', ' three']) {
            await page.keyboard.type(word);
            await new Promise(r => setTimeout(r, 500));   // the pause that ends a step (04c-history.js)
            seen.push(await doc());
        }
        const label = start ? 'an opened file' : 'a new document';
        for (let i = 2; i >= 0; i--) {
            await ctrl('KeyZ'); await quiet();
            same(label + ': Ctrl+Z ' + (3 - i) + ' takes back one stretch of typing', await doc(), seen[i]);
        }
        await ctrl('KeyZ'); await quiet();
        same(label + ': one more changes nothing', await doc(), seen[0]);
    }
});

// Typing at the end of a line that ends in spaces changes nothing but what is typed (2026-11-22).
//
// Preview drew a line's last trailing space as an ordinary space, which the browser treats as
// nothing at the end of a line: typing beside it deleted it. "fix. " + Q saved "fix.Q", a
// Markdown line break "virt.  " + Q saved "virt. Q" (one space and the break gone), and
// "**Scrolling:** " + Q saved "**Scrolling:Q**". Trailing spaces are now drawn as no-break
// spaces, which the browser keeps; the letter goes after them, as End puts it in Source.
group('Spaces at the end of a line', { pad: true, width: 1100, host: true }, async ({ page, same, quiet }) => {
    const line1 = () => page.evaluate(() => getMarkdownContent(false).split('\n')[1]);
    const atEnd = async (raw) => {
        await page.evaluate((l) => { setSourceDocExt('md'); handleCommand('view_set:mode:wysiwyg'); loadMarkdownContent('Top\n' + l + '\nNext'); }, raw);
        await quiet();
        const b = await page.evaluate(() => { const r = document.querySelector('#editor .block[data-model-index="1"]').getBoundingClientRect(); return { x: r.left + 10, y: r.top + r.height / 2 }; });
        await page.mouse.click(b.x, b.y);
        await page.keyboard.press('End');
        await quiet();
    };

    for (const raw of ['fix. ', 'virt.  ', 'virt.   ', '**Scrolling:** ', '- item ', '## Heading  ', '> quoted  ']) {
        await atEnd(raw);
        await page.keyboard.type('Q'); await quiet();
        same(JSON.stringify(raw) + ' + Q at the end keeps its spaces', await line1(), raw + 'Q');
        await page.keyboard.press('Backspace'); await quiet();
        same(JSON.stringify(raw) + ' then Backspace is the line as it was', await line1(), raw);
    }
    await atEnd('virt.  ');
    await page.keyboard.type('Q'); await quiet();
    await page.keyboard.down('Control'); await page.keyboard.press('KeyZ'); await page.keyboard.up('Control'); await quiet();
    same('Ctrl+Z after typing at the end of a line break gives it back, spaces and all', await line1(), 'virt.  ');
    await page.evaluate(() => handleCommand('view_set:mode:source'));
    await quiet();
    same('and Source shows the same line', await page.evaluate(() => sourceEditor.value.split('\n')[1]), 'virt.  ');
});

// Source: one Backspace on a line holding only a list or quote marker removes the marker
// (Ed, 2026-11-22), as Preview does. Enter writes "- " / "> " for you; Backspace used to
// take back only the space and leave a lone "-" or ">". Everywhere else Backspace deletes
// one character. Also: Enter on a task item continues it as a task item ("- [ ] "), and an
// empty one ends the list, as in Preview.
group('Markers in Source', { seconds: 90, pad: true, width: 1100, host: true }, async ({ page, same }) => {
    const quiet = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => setTimeout(r, 40))));
    const val = () => page.evaluate(() => sourceEditor.value);
    const key = async (k, ctrl) => { if (ctrl) await page.keyboard.down('Control'); await page.keyboard.press(k); if (ctrl) await page.keyboard.up('Control'); await quiet(); };
    // Source holding `doc`, the caret at the end of line `li` (or at `col`), focused.
    const at = async (doc, li, col) => {
        await page.evaluate((d) => { setSourceDocExt('md'); handleCommand('view_set:mode:source'); loadMarkdownContent(d); }, doc);
        await quiet();
        await page.evaluate((l, c) => {
            const lines = sourceEditor.value.split('\n'); let p = 0;
            for (let k = 0; k < l; k++) p += lines[k].length + 1;
            p += c == null ? lines[l].length : c;
            sourceEditor.focus(); sourceEditor.setSelectionRange(p, p);
        }, li, col);
        await quiet();
    };

    console.log('\n=== Enter continues the marker, one Backspace takes all of it back ===');
    for (const [line, cont] of [['- item', '- '], ['* item', '* '], ['+ item', '+ '], ['1. item', '2. '], ['2) item', '3) '],
        ['- [ ] task', '- [ ] '], ['- [x] done', '- [ ] '], ['  - nested', '  - '], ['> quoted', '> '], ['> > deep', '> > ']]) {
        await at('Top\n' + line + '\nEnd', 1);
        await key('Enter');
        same(JSON.stringify(line) + ': Enter continues with ' + JSON.stringify(cont), await val(), 'Top\n' + line + '\n' + cont + '\nEnd');
        await key('Backspace');
        same(JSON.stringify(line) + ': one Backspace leaves an empty line', await val(), 'Top\n' + line + '\n\nEnd');
        await key('KeyZ', true);
        same(JSON.stringify(line) + ': Ctrl+Z brings the marker back', await val(), 'Top\n' + line + '\n' + cont + '\nEnd');
    }
    await at('> [!NOTE]\n> body\nEnd', 1);
    await key('Enter'); await key('Backspace');
    same('callout body: Enter, Backspace leaves an empty line', await val(), '> [!NOTE]\n> body\n\nEnd');

    console.log('\n=== Enter keeps the indent of the line it leaves ===');
    for (const [line, cont] of [['    four spaces', '    '], ['\t\ttwo tabs', '\t\t'], ['no indent', '']]) {
        await at('Top\n' + line + '\nEnd', 1);
        await key('Enter');
        same(JSON.stringify(line), await val(), 'Top\n' + line + '\n' + cont + '\nEnd');
    }

    console.log('\n=== everywhere else Backspace deletes one character ===');
    await at('Top\n- ab\nEnd', 1);
    await key('Backspace');
    same('text on the line: one character', await val(), 'Top\n- a\nEnd');
    await at('Top\n- \nEnd', 1, 1);
    await key('Backspace');
    same('caret before the space: one character', await val(), 'Top\n \nEnd');
    await at('Top\n- after\nEnd', 1, 2);
    await key('Backspace');
    same('text after the caret: one character', await val(), 'Top\n-after\nEnd');
    await at('```\n- \n```\nEnd', 1);
    await key('Backspace');
    same('inside a code fence: one character', await val(), '```\n-\n```\nEnd');
    await at('Top\n- \nEnd', 1);
    await page.evaluate(() => { sourceEditor.setSelectionRange(4, 6); });
    await key('Backspace');
    same('a selection: deleted as usual', await val(), 'Top\n\nEnd');
    await at('Top\n> [!NOTE]\nEnd', 1);
    await key('Backspace');
    same('a callout header is text: one character', await val(), 'Top\n> [!NOTE\nEnd');

    console.log('\n=== an empty task item ends the list ===');
    // As for an empty "- ": the marker goes and the caret moves to a new line below.
    for (const empty of ['- ', '- [ ] ']) {
        await at('Top\n' + empty + '\nEnd', 1);
        await key('Enter');
        same('Enter on an empty ' + JSON.stringify(empty) + ' ends the list', await val(), 'Top\n\n\nEnd');
    }
});

// Typing in a line keeps the parts of it Preview draws differently (2026-12-08). Found by putting a
// real user's own notes (646 files outside the development folder) through the round trip:
//   - No-break spaces (text pasted from Word or a web page: "Mr. Smith", ".  Then"). Preview
//     rebuilds them as spaces, and typing BETWEEN two of them saved the whole line that way.
//   - A run of asterisks or underscores ("' *****" as a comment rule, "Signature: ______"). It drew
//     as empty bold and italic -- one asterisk on screen for seventeen -- and End + typing saved two
//     more asterisks than the line had, with the letter in the wrong place.
// Real clicks and keys, in the middle of a large document: two pages, then 1-column.
for (const [layout, cmd] of Object.entries(LAYOUTS)) group('Characters that are not seen' + ', ' + layout, { seconds: 90, width: 1280, height: 860 }, async ({ page, ok }) => {
    const LARGE = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n').split('\n');
    const MID = (() => {
        let fence = false;
        for (let i = 0; i < LARGE.length; i++) {
            if (/^\s*(```|~~~)/.test(LARGE[i])) fence = !fence;
            else if (!fence && i >= LARGE.length / 2 && !LARGE[i].trim() && !(LARGE[i - 1] || '').trim().startsWith('|')) return i;
        }
        throw new Error('no blank line outside a fence');
    })();
    const NB = ' ';
    const NBSP_LINE = 'T023 Mr.' + NB + 'Smith Wmeets Dr.' + NB + 'Jones at noon.' + NB + ' Then left.';
    const STAR_LINE = "T021 rule ' *****************";
    const LINE_LINE = 'T022 Signature: ____________';
    const PIECE = ['', NBSP_LINE, '', STAR_LINE, '', LINE_LINE, ''];
    const DOC = LARGE.slice(0, MID).concat(PIECE, LARGE.slice(MID)).join('\n');
    const kb = page.keyboard;
    const pt = (w) => page.evaluate((w) => {
        const tw = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT); let t;
        while ((t = tw.nextNode())) {
            const i = t.nodeValue.indexOf(w); if (i < 0) continue;
            const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + 1);
            const b = r.getBoundingClientRect();
            if (b.width && b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight) return { x: b.left + 1, y: b.top + b.height / 2 };
        }
        return null;
    }, w);
    const lines = async () => (await page.evaluate(() => getMarkdownContent(false))).split('\n');
    const CASES = [
        // [name, word to click, keys after the click, the line, what it must become]
        ['typing between two no-break spaces keeps both', 'Wmeets', [], NBSP_LINE, NBSP_LINE.replace('Wmeets', 'XWmeets')],
        ['End + typing on a line of asterisks', 'T021', ['End'], STAR_LINE, STAR_LINE + 'X'],
        ['End + typing on a line of underscores', 'T022', ['End'], LINE_LINE, LINE_LINE + 'X']
    ];
    await page.evaluate((c, d) => {
        handleCommand('view_set:mode:preview'); handleCommand(c);
        loadMarkdownContent(d);
    }, cmd, DOC);
    await sleep(400);
    const premise = await page.evaluate(() => ({ mounted: document.querySelectorAll('#editor .block').length, blocks: DocumentModel.blocks.length }));
    ok(premise.mounted < premise.blocks, layout + ': the document is long enough that Preview holds only part of it (' + premise.mounted + ' of ' + premise.blocks + ')');
    await page.evaluate(() => goToModelBlock(DocumentModel.blocks.findIndex(b => b.raw.indexOf('T023') >= 0)));
    await sleep(500);
    const shown = await page.evaluate(() => {
        const b = DocumentModel.blocks.findIndex(x => x.raw.indexOf('T021') >= 0);
        const el = document.querySelector('#editor .block[data-model-index="' + b + '"]');
        return el ? el.innerText : null;
    });
    ok(shown && shown.indexOf('*****************') >= 0, layout + ': the seventeen asterisks are on screen (' + JSON.stringify(shown) + ')');
    for (const [name, word, keys, line, want] of CASES) {
        const label = layout + ', ' + name;
        await page.evaluate((d) => loadMarkdownContent(d), DOC);
        await sleep(300);
        await page.evaluate(() => goToModelBlock(DocumentModel.blocks.findIndex(b => b.raw.indexOf('T023') >= 0)));
        await sleep(500);
        const at = await pt(word);
        if (!at) { ok(false, label + ' (premise: "' + word + '" on screen)'); continue; }
        const before = await lines();
        await page.mouse.click(at.x, at.y);
        await sleep(60);
        for (const k of keys) await kb.press(k);
        await kb.type('X');
        await sleep(300);
        const after = await lines();
        const exp = before.map(l => l === line ? want : l);
        const diff = [];
        for (let i = 0; i < Math.max(exp.length, after.length); i++) if (exp[i] !== after[i]) diff.push(JSON.stringify(after[i]) + ' want ' + JSON.stringify(exp[i]));
        ok(diff.length === 0, label + ': only the letter typed changes the file' + (diff.length ? ' -- ' + diff.slice(0, 2).join('; ') : ''));
    }
});

// Lines that start with "|" are a table only when the second has a separator row under the first
// (Ed approved, 2026-12-08). Every other such line is a line of its own. They used to be one
// block whatever they were: a folder tree drawn with "|--" (98 lines of a real user's notes)
// showed as one paragraph, and a letter typed in a middle line saved the whole run onto one line.
// Real clicks and keys, in the middle of a large document: two pages, then 1-column.
group('Lines with a pipe', { seconds: 90, width: 1280, height: 1000 }, async ({ page, ok }) => {
    const LARGE = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n').split('\n');
    const MID = (() => {
        let fence = false;
        for (let i = 0; i < LARGE.length; i++) {
            if (/^\s*(```|~~~)/.test(LARGE[i])) fence = !fence;
            else if (!fence && i >= LARGE.length / 2 && !LARGE[i].trim() && !(LARGE[i - 1] || '').trim().startsWith('|')) return i;
        }
        throw new Error('no blank line outside a fence');
    })();
    const TREE = ['   |-- P031 save', '   |   |-- Wurope', '   |-- source'];
    const ROWS = ['| P032 a | b |', '| Wcee | d |', '| e | f |'];
    const TABLE = ['| P033 h | i |', '|---|---|', '| Wone | 2 |'];
    const PIECE = [''].concat(TREE, [''], ROWS, [''], TABLE, ['']);
    const DOC = LARGE.slice(0, MID).concat(PIECE, LARGE.slice(MID)).join('\n');
    const kb = page.keyboard;
    const pt = (w) => page.evaluate((w) => {
        const tw = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT); let t;
        while ((t = tw.nextNode())) {
            const i = t.nodeValue.indexOf(w); if (i < 0) continue;
            const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + 1);
            const b = r.getBoundingClientRect();
            if (b.width && b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight) return { x: b.left + 1, y: b.top + b.height / 2 };
        }
        return null;
    }, w);
    const lines = async () => (await page.evaluate(() => getMarkdownContent(false))).split('\n');
    const open = async () => {
        await page.evaluate((d) => loadMarkdownContent(d), DOC);
        await sleep(300);
        await page.evaluate(() => goToModelBlock(DocumentModel.blocks.findIndex(b => b.raw.indexOf('P031') >= 0)));
        await sleep(500);
    };
    // [name, word to click, keys, the line, what it must become (null: split in two, nothing lost)]
    const CASES = [
        ['a letter typed in the middle line of a folder tree', 'Wurope', ['X'], TREE[1], TREE[1].replace('Wurope', 'XWurope')],
        ['Backspace in the middle line of a folder tree', 'Wurope', ['Backspace'], TREE[1], TREE[1].replace(' Wurope', 'Wurope')],
        ['Enter in the middle line of a folder tree', 'Wurope', ['Enter'], TREE[1], null],
        ['a letter typed in the middle row of rows with no separator', 'Wcee', ['X'], ROWS[1], ROWS[1].replace('Wcee', 'XWcee')],
        ['a letter typed in a cell of a real table', 'Wone', ['X'], TABLE[2], TABLE[2].replace('Wone', 'XWone')]
    ];
    for (const [layout, cmd] of Object.entries(LAYOUTS)) {
        await page.evaluate((c) => {
            handleCommand('view_set:mode:preview'); handleCommand(c);
        }, cmd);
        await open();
        const seen = await page.evaluate(() => {
            const el = (re) => { const i = DocumentModel.blocks.findIndex(b => re.test(b.raw)); return document.querySelector('#editor .block[data-model-index="' + i + '"]'); };
            const tree = el(/Wurope/), rows = el(/Wcee/), table = el(/Wone/);
            return {
                mounted: document.querySelectorAll('#editor .block').length, blocks: DocumentModel.blocks.length,
                // Leading spaces are drawn as no-break spaces, so they show.
                tree: tree ? tree.innerText.replace(/ /g, ' ') : null, rows: rows ? rows.innerText.replace(/ /g, ' ') : null,
                table: !!(table && table.querySelector('table')), tableRaw: (DocumentModel.blocks.find(b => /Wone/.test(b.raw)) || {}).raw
            };
        });
        ok(seen.mounted < seen.blocks, layout + ': the document is long enough that Preview holds only part of it (' + seen.mounted + ' of ' + seen.blocks + ')');
        ok(seen.tree === TREE[1], layout + ': the folder tree\'s middle line is a line of its own (' + JSON.stringify(seen.tree) + ')');
        ok(seen.rows === ROWS[1], layout + ': so is a row with no separator under its first (' + JSON.stringify(seen.rows) + ')');
        ok(seen.table && seen.tableRaw === TABLE.join('\n'), layout + ': a real table is still one table');
        for (const [name, word, keys, line, want] of CASES) {
            const label = layout + ', ' + name;
            await open();
            const at = await pt(word);
            if (!at) { ok(false, label + ' (premise: "' + word + '" on screen)'); continue; }
            const before = await lines();
            await page.mouse.click(at.x, at.y);
            await sleep(60);
            for (const k of keys) { if (k.length === 1) await kb.type(k); else await kb.press(k); }
            await sleep(300);
            const after = await lines();
            const k = before.indexOf(line);
            let exp;
            if (want !== null) exp = before.map(l => l === line ? want : l);
            else {
                // Split in two at the caret, nothing lost: the two lines put together are the line.
                const a = after[k], b = after[k + 1];
                const whole = (a || '') + (b || '');
                const kept = a !== undefined && b !== undefined && (whole === line || (a.replace(/\s+$/, '') + ' ' + b.replace(/^\s+/, '')) === line);
                ok(kept && after.length === before.length + 1, label + ': the line splits in two and nothing is lost -- ' + JSON.stringify([a, b]));
                exp = before.slice(0, k).concat([a, b], before.slice(k + 1));
            }
            const diff = [];
            for (let i = 0; i < Math.max(exp.length, after.length); i++) if (exp[i] !== after[i]) diff.push(JSON.stringify(after[i]) + ' want ' + JSON.stringify(exp[i]));
            ok(diff.length === 0, label + ': only that line changes in the file' + (diff.length ? ' -- ' + diff.slice(0, 2).join('; ') : ''));
        }
    }
});

// Enter in a quote or callout goes on in it, as Enter goes on in a list, and Enter on an
// empty quote line leaves it (Ed approved 2026-11-21). Keys are pressed, in Preview and
// Source, and each case checks the whole saved file.
group('Enter in a quote', { seconds: 45, pad: true, width: 1400 }, async ({ page, same }) => {
    const saved = () => page.evaluate(() => (state.mode === 'source' ? sourceEditor.value : getMarkdownContent(false)));
    const load = async (md, mode) => {
        await page.evaluate((m) => { setSourceDocExt('md'); loadMarkdownContent(m); }, md);
        await page.evaluate((m) => handleCommand('view_set:mode:' + m), mode || 'wysiwyg');
        await settled(page);
    };
    const at = async (i, key) => {
        const el = await page.$('#editor .block[data-model-index="' + i + '"]');
        await el.click();
        await page.keyboard.press(key || 'End');
    };
    const keys = async (...seq) => {
        for (const k of seq) {
            if (['Enter', 'Home', 'End', 'Backspace'].indexOf(k) >= 0) await page.keyboard.press(k);
            else await page.keyboard.type(k);
        }
        await settled(page);
    };
    const srcAt = async (pos) => page.evaluate((p) => { sourceEditor.focus(); sourceEditor.setSelectionRange(p, p); }, pos);

    console.log('\n=== Preview ===');
    // Typed on the file's empty last line: about the end of the FILE, so the small file only.
    if (!LARGE) {
        await load('Intro\n');
        await at(1);
        await keys('> [!TIP]', 'Enter', 'Body', 'Enter', 'Enter', 'After');
        same('type a callout header, Enter, a body, Enter twice to leave', await saved(), 'Intro\n> [!TIP]\n> Body\n\nAfter');
    }

    await load('> [!NOTE]\n> Body line\n\nNext.');
    await at(1); await keys('Enter', 'Added');
    same('Enter at the end of a body line goes on in the box', await saved(), '> [!NOTE]\n> Body line\n> Added\n\nNext.');
    same('Undo takes it back', await page.evaluate(() => { HistoryManager.undo(); HistoryManager.undo(); return getMarkdownContent(false); }),
        '> [!NOTE]\n> Body line\n\nNext.');

    await load('> [!WARNING]\n> Body');
    await at(0); await keys('Enter', 'X');
    same('Enter at the end of the header starts a body line', await saved(), '> [!WARNING]\n> X\n> Body');

    await load('> Hello world');
    await at(0);
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowLeft');
    await keys('Enter');
    same('Enter in the middle of a quote line: both halves stay in the quote', await saved(), '> Hello\n> world');

    await load('> [!NOTE]\n> Body');
    await at(1, 'Home'); await keys('Enter');
    same('Enter at the start of a body line leaves an empty quote line, not a gap in the box', await saved(), '> [!NOTE]\n> \n> Body');

    await load('> a');
    await at(0); await page.keyboard.down('Shift'); await page.keyboard.press('Enter'); await page.keyboard.up('Shift');
    await keys('X');
    same('Shift+Enter gives a line without the marker', await saved(), '> a\nX');

    await load('- one');
    await at(0); await keys('Enter', 'two');
    same('lists are as before', await saved(), '- one\n- two');

    console.log('\n=== Source ===');
    await load('> [!NOTE]\n> a', 'source');
    await srcAt(13); await keys('Enter', 'b');
    same('Source: Enter at the end of a callout line goes on in it', await saved(), '> [!NOTE]\n> a\n> b');
    await load('> a\n> ', 'source');
    await srcAt(6); await keys('Enter', 'c');
    same('Source: Enter on an empty quote line leaves the quote', await saved(), '> a\n\nc');
    await load('> text', 'source');
    await srcAt(2); await keys('Enter');
    same('Source: Enter right after the marker of a line with text does not end the quote', await saved(), '> \n> text');
    await load('> > deep', 'source');
    await srcAt(8); await keys('Enter', 'x');
    same('Source: a nested quote keeps its depth', await saved(), '> > deep\n> > x');
    await load('```\n> prompt\n```', 'source');
    await srcAt(12); await keys('Enter', 'x');
    same('Source: inside a code fence ">" is left alone', await saved(), '```\n> prompt\nx\n```');
    await load('- one', 'source');
    await srcAt(5); await keys('Enter', 'two');
    same('Source: lists are as before', await saved(), '- one\n- two');
});

// When a numbered item stops being one, the numbers below it close the gap (2026-11-22).
//
// Backspace at the start of "2. b" in "1. a / 2. b / 3. c" makes it plain text; "3. c" stayed
// 3, so the list below read 3 after 1. The items below now go on from the nearest numbered
// item above at their level (or from 1). Inserting an item already renumbered
// (renumberOrderedListAfter); this is the other direction. Preview, by keys.
group('Numbered lists', { pad: true, width: 1100, host: true }, async ({ page, same, quiet }) => {
    const md = () => page.evaluate(() => getMarkdownContent(false).replace(/\n+$/, ''));
    const key = async (k, ctrl) => { if (ctrl) await page.keyboard.down('Control'); await page.keyboard.press(k); if (ctrl) await page.keyboard.up('Control'); await quiet(); };
    // Preview holding `doc`, the caret at the start of line `li`'s text, by a click and Home.
    const startOf = async (doc, li) => {
        await page.evaluate((d) => { setSourceDocExt('md'); handleCommand('view_set:mode:wysiwyg'); loadMarkdownContent(d); }, doc);
        await quiet();
        const b = await page.evaluate((l) => { const r = document.querySelector('#editor .block[data-model-index="' + l + '"]').getBoundingClientRect(); return { x: r.right - 20, y: r.top + r.height / 2 }; }, li);
        await page.mouse.click(b.x, b.y);
        await key('Home');
    };

    const ABC = '1. a\n2. b\n3. c\n4. d';
    console.log('\n=== Backspace at the start of a numbered item ===');
    await startOf(ABC, 1); await key('Backspace');
    same('a middle item: the ones below close the gap', await md(), '1. a\nb\n2. c\n3. d');
    await key('KeyZ', true);
    same('Ctrl+Z puts the list back as it was', await md(), ABC);
    await startOf(ABC, 0); await key('Backspace');
    same('the first item: the ones below start from 1', await md(), 'a\n1. b\n2. c\n3. d');
    await startOf(ABC, 3); await key('Backspace');
    same('the last item: nothing below to change', await md(), '1. a\n2. b\n3. c\nd');
    await startOf('1. first\n2. second', 0); await key('Enter'); await key('Backspace');
    same('Enter then Backspace at the start of the first item (the case it was found by)', await md(), '1. \nfirst\n2. second');

    console.log('\n=== what it leaves alone ===');
    await startOf('1. a\n   1. x\n   2. y\n2. b', 1); await key('Backspace');
    same('a nested numbered item moves out a level: it takes the next number there, the rest follow', await md(), '1. a\n2. x\n   1. y\n3. b');
    await startOf('- a\n- b\n- c', 1); await key('Backspace');
    same('a bulleted list has no numbers to change', await md(), '- a\nb\n- c');
    await startOf('1. a\n2. b\n\nAfter\n\n5. later', 1); await key('Backspace');
    same('the list ends at the blank line; a later list keeps its own numbers', await md(), '1. a\nb\n\nAfter\n\n5. later');

    console.log('\n=== Format > Normal Text on a numbered item ===');
    await startOf(ABC, 1);
    await page.evaluate(() => { applyFormatting('para'); });
    await quiet();
    same('Normal Text: the ones below close the gap too', await md(), '1. a\nb\n2. c\n3. d');
    await key('KeyZ', true);
    same('Ctrl+Z after Normal Text puts the list back', await md(), ABC);

    console.log('\n=== the same in Source ===');
    await page.evaluate((d) => { setSourceDocExt('md'); handleCommand('view_set:mode:source'); loadMarkdownContent(d); }, ABC);
    await quiet();
    await page.evaluate(() => { sourceEditor.focus(); sourceEditor.setSelectionRange(9, 9); applyFormatting('para'); });
    await quiet();
    same('Source Normal Text on "2. b": the ones below close the gap', await page.evaluate(() => sourceEditor.value), '1. a\nb\n2. c\n3. d');
    same('and the caret is still in "b", where it was', await page.evaluate(() => sourceEditor.selectionStart), 6);
    await key('KeyZ', true);
    same('Ctrl+Z puts the Source list back', await page.evaluate(() => sourceEditor.value), ABC);
});

await finish();
