/**
 * Formats on words and lines: Preview and Source write the same, and only the marks change (page-suite.mjs).
 */
import fs from 'fs';
import path from 'path';
import { group, finish, here, sleep, appDir } from './page-suite.mjs';
import { settled } from './settle.mjs';
import { LAYOUTS } from './layouts.mjs';

// Every formatting command gives the same result in Preview and Source.
//
// Each command runs the way a menu runs it (freeze, then applyFormatting) on a caret, a word
// selected with Shift+arrows, and a selection over two lines made with Shift+ArrowDown; then a
// letter is typed. The saved text, and the text after the letter, must be the same in both
// views. Bold, italic, strike and code over two lines mark what is selected, not the whole of
// the first and last lines (Ed, 2026-11-14). (Found 2026-11-21: Source marked whole lines and
// left them selected, so the next letter replaced both; Preview did the same with a keyboard
// selection; Source left markers selected around a word, so typing over it dropped the bold.)
group('Preview and Source agree', { seconds: 200, pad: true, width: 1400 }, async ({ page, same }) => {
    const DOC = 'One two three\nFour five six\nSeven';
    const CMDS = ['bold', 'italic', 'strike', 'code', 'h2', 'quote', 'list', 'ol', 'checklist', 'para', 'callout:note'];
    const SITS = [['caret', 4, 4], ['word', 4, 7], ['2 lines', 4, -1]];
    const RULE = {   // what is selected, over two lines
        bold: 'One **two three**\n**Four** five six\nSeven',
        italic: 'One *two three*\n*Four* five six\nSeven',
        strike: 'One ~~two three~~\n~~Four~~ five six\nSeven',
        code: 'One `two three`\n`Four` five six\nSeven'
    };
    await page.evaluate(() => { postMsg = function () {}; });
    const saved = () => page.evaluate(() => (state.mode === 'source' ? sourceEditor.value : getMarkdownContent(false)));
    for (const cmd of CMDS) for (const [sit, a, b] of SITS) {
        const res = {};
        for (const mode of ['wysiwyg', 'source']) {
            await page.evaluate((m) => { setSourceDocExt('md'); loadMarkdownContent(m); }, DOC);
            await page.evaluate((m) => handleCommand('view_set:mode:' + m), mode);
            await settled(page);
            if (mode === 'source') {
                await page.evaluate((x) => { sourceEditor.focus(); sourceEditor.setSelectionRange(x, x); }, a);
            } else {
                // Clicked by place: under load the line can be drawn again between finding it and clicking.
                const at = await page.evaluate(() => { const r = lineOnPage(0).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
                await page.mouse.click(at[0], at[1]); await page.keyboard.press('Home');
                for (let i = 0; i < a; i++) await page.keyboard.press('ArrowRight');
            }
            await page.keyboard.down('Shift');
            if (b > a) for (let i = a; i < b; i++) await page.keyboard.press('ArrowRight');
            if (b < 0) await page.keyboard.press('ArrowDown');
            await page.keyboard.up('Shift');
            await page.evaluate((c) => { applyFormatting(c); }, cmd);
            await settled(page);
            const out = await saved();
            await page.keyboard.type('Z');
            await settled(page);
            res[mode] = { out, typed: await saved() };
        }
        const label = cmd + ', ' + sit;
        same(label + ': Preview and Source write the same', res.wysiwyg.out, res.source.out);
        same(label + ': a letter typed next lands the same', res.wysiwyg.typed, res.source.typed);
        if (sit === '2 lines' && RULE[cmd]) {
            same(label + ': Preview marks what is selected', res.wysiwyg.out, RULE[cmd]);
            same(label + ': Source marks what is selected', res.source.out, RULE[cmd]);
        }
    }
});

// Bold and italic mark what is selected, and nothing else (Ed, 2026-11-14) -- also when the
// selection ends at the very start of a line. That line is in the selection's range but has
// nothing of it selected, and in 0.27.1 both ways in marked the whole first line, words
// before the selection too:
//   - a drag from a word to the start of the next (nested) item: "- **T013 T014 bullet**"
//   - Shift+click from mid-line to the start of a line two lines on: "  - **T015 T016 nested**"
//
// In the middle of a large document, two pages first, then 1-column.
for (const [layout, cmd] of Object.entries(LAYOUTS)) group('At the start of a line' + ', ' + layout, { seconds: 90, width: 1280, height: 860 }, async ({ page, ok }) => {
    const LARGE = fs.readFileSync(path.join(appDir, 'tests', 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n').split('\n');
    // Halfway, at a blank line outside any code fence (halfway itself is inside one).
    const MID = (() => {
        let fence = false;
        for (let i = 0; i < LARGE.length; i++) {
            if (/^\s*(```|~~~)/.test(LARGE[i])) fence = !fence;
            else if (!fence && i >= LARGE.length / 2 && !LARGE[i].trim() && !(LARGE[i - 1] || '').trim().startsWith('|')) return i;
        }
        throw new Error('no blank line outside a fence');
    })();
    const PIECE = ['', '- T013 T014 bullet', '  - T015 T016 nested', '- [ ] T017 T018 task', '- [x] T019 T020 done', ''];
    const DOC = LARGE.slice(0, MID).concat(PIECE, LARGE.slice(MID)).join('\n');
    console.log('alive');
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
        ['drag from T014 to the start of the nested item', 'T014', 'T015', 'drag',
            { '- T013 T014 bullet': '- T013 {T014 bullet}' }],
        ['Shift+click from T016 to the start of the T019 line', 'T016', 'T019', 'shift',
            { '  - T015 T016 nested': '  - T015 {T016 nested}', '- [ ] T017 T018 task': '- [ ] {T017 T018 task}' }]
    ];
    for (const [name, A, B, gesture, want] of CASES) {
        for (const [key, mk] of [['b', '**'], ['i', '*']]) {
            const label = layout + ', Ctrl+' + key.toUpperCase() + ', ' + name;
            await page.evaluate((c, d) => {
                handleCommand('view_set:mode:preview'); handleCommand(c);
                loadMarkdownContent(d);
            }, cmd, DOC);
            await sleep(400);
            await page.evaluate(() => {
                const i = DocumentModel.blocks.findIndex(b => b.raw.indexOf('T013') >= 0);
                goToModelBlock(i);
            });
            await sleep(500);
            const a = await pt(A), b = await pt(B);
            if (!a || !b) { ok(false, label + ' (premise: both words on screen ' + JSON.stringify([a, b]) + ')'); continue; }
            const before = await lines();
            if (gesture === 'drag') {
                await page.mouse.move(a.x, a.y); await page.mouse.down();
                await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 3 });
                await page.mouse.move(b.x, b.y, { steps: 3 }); await page.mouse.up();
            } else {
                await page.mouse.click(a.x, a.y); await sleep(50);
                await kb.down('Shift'); await page.mouse.click(b.x, b.y); await kb.up('Shift');
            }
            await sleep(80);
            await kb.down('Control'); await kb.press(key); await kb.up('Control');
            await sleep(300);
            const after = await lines();
            const exp = before.map(l => want[l] !== undefined ? want[l].replace('{', mk).replace('}', mk) : l);
            const diff = [];
            for (let i = 0; i < Math.max(exp.length, after.length); i++) if (exp[i] !== after[i]) diff.push(JSON.stringify(after[i]) + ' want ' + JSON.stringify(exp[i]));
            ok(diff.length === 0, label + ': only the selected words are marked' + (diff.length ? ' -- ' + diff.slice(0, 2).join('; ') : ''));
        }
    }
});

// Link and table commands, Preview against Source.
//
// Link (through its dialog) on a word, on a bare caret, over two lines; Insert Table (through
// its picker) mid-line, on an empty line and at the end; Bold on a word in a table cell; Heading
// and Quote on a table. Then a letter is typed. Prints both views side by side and fails where
// the saved text, or the text after the typed letter, differs between them.
group('Links and tables', { seconds: 200, width: 1400 }, async ({ page, ok }) => {
    const VERBOSE = !!process.env.VERBOSE;

    const TABLE = '| a | b |\n| --- | --- |\n| cell one | two |';
    const CASES = [
        // [label, doc, where: {line, from, to} (to -1 = Shift+Down), action]
        ['link on a word', 'One two three\nFour five', { line: 0, from: 4, to: 7 }, 'link'],
        ['link on a caret', 'One two three\nFour five', { line: 0, from: 4, to: 4 }, 'link'],
        ['link over two lines', 'One two three\nFour five', { line: 0, from: 4, to: -1 }, 'link'],
        ['table mid-line', 'One two three\nFour five', { line: 0, from: 4, to: 4 }, 'table'],
        ['table on an empty line', 'One\n\nFour five', { line: 1, from: 0, to: 0 }, 'table'],
        ['table at the end', 'One two', { line: 0, from: 7, to: 7 }, 'table'],
        ['bold in a table cell', 'Intro\n' + TABLE, { cell: 'cell one', from: 0, to: 4 }, 'bold'],
        ['heading on a table', 'Intro\n' + TABLE, { cell: 'cell one', from: 2, to: 2 }, 'h2'],
        ['quote on a table', 'Intro\n' + TABLE, { cell: 'cell one', from: 2, to: 2 }, 'quote'],
    ];
    await page.evaluate(() => { postMsg = function () {}; });
    const saved = () => page.evaluate(() => (state.mode === 'source' ? sourceEditor.value : getMarkdownContent(false)));

    for (const [label, doc, where, action] of CASES) {
        const res = {};
        for (const mode of ['wysiwyg', 'source']) {
            await page.evaluate((m) => { setSourceDocExt('md'); loadMarkdownContent(m); }, doc);
            await page.evaluate((m) => handleCommand('view_set:mode:' + m), mode);
            await settled(page);
            if (mode === 'source') {
                // Character offset of the start point in the raw text.
                const base = await page.evaluate((w, d) => {
                    if (w.cell) return d.indexOf(w.cell) + w.from;
                    return d.split('\n').slice(0, w.line).reduce((n, l) => n + l.length + 1, 0) + w.from;
                }, where, doc);
                await page.evaluate((x) => { sourceEditor.focus(); sourceEditor.setSelectionRange(x, x); }, base);
            } else if (where.cell) {
                await page.evaluate((txt, off) => {
                    const td = [...document.querySelectorAll('#editor td')].find(c => c.textContent.trim() === txt);
                    const tn = document.createTreeWalker(td, NodeFilter.SHOW_TEXT).nextNode();
                    const r = document.createRange(); r.setStart(tn, off); r.collapse(true);
                    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
                    document.getElementById('editor').focus();
                }, where.cell, where.from);
            } else {
                const el = await page.$('#editor .block[data-model-index="' + where.line + '"]');
                await el.click(); await page.keyboard.press('Home');
                for (let i = 0; i < where.from; i++) await page.keyboard.press('ArrowRight');
            }
            await page.keyboard.down('Shift');
            if (where.to > where.from) for (let i = where.from; i < where.to; i++) await page.keyboard.press('ArrowRight');
            if (where.to < 0) await page.keyboard.press('ArrowDown');
            await page.keyboard.up('Shift');
            await page.evaluate((c) => { applyFormatting(c); }, action);
            await settled(page);
            let note = '';
            if (action === 'link') {
                const open = await page.evaluate(() => { const m = document.getElementById('linkModal'); return !!m && !m.hidden; });
                if (open) {
                    await page.focus('#linkModalHref');
                    await page.keyboard.type('https://x.com');
                    await page.keyboard.press('Enter');
                    await settled(page);
                } else note = '(no dialog)';
            }
            if (action === 'table') {
                const cell = await page.evaluate(() => {
                    const cs = [...document.querySelectorAll('#tableSizePicker .tz-table-picker-cell')];
                    if (!cs.length) return null;
                    const r = cs[11].getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
                });
                if (cell) { await page.mouse.move(cell.x, cell.y); await page.mouse.click(cell.x, cell.y); await settled(page); }
                else note = '(no picker)';
            }
            const out = await saved();
            await page.keyboard.type('Z');
            await settled(page);
            res[mode] = { out, typed: await saved(), note };
        }
        const typedSame = res.wysiwyg.typed === res.source.typed;
        const good = res.wysiwyg.out === res.source.out && typedSame;
        ok(good, label);
        if (VERBOSE || !good) {
            console.log('       P ' + res.wysiwyg.note + JSON.stringify(res.wysiwyg.out) + '  Z=' + JSON.stringify(res.wysiwyg.typed));
            console.log('       S ' + res.source.note + JSON.stringify(res.source.out) + '  Z=' + JSON.stringify(res.source.typed));
        }
    }

    for (const [label, doc, where, wantTyped] of [
        ['bare-caret link Undo + type', 'One two three\nFour five', { line: 0, from: 4 }, 'One !two three\nFour five'],
        ['table cell bare-caret link Undo + type', 'Intro\n' + TABLE, { cell: 'cell one', from: 5 }, 'Intro\n| a | b |\n| --- | --- |\n| cell !one | two |'],
    ]) {
        const res = {};
        for (const mode of ['wysiwyg', 'source']) {
            await page.evaluate((m) => { setSourceDocExt('md'); loadMarkdownContent(m); }, doc);
            await page.evaluate((m) => handleCommand('view_set:mode:' + m), mode);
            await settled(page);
            if (mode === 'source') {
                const base = await page.evaluate((w, d) => {
                    if (w.cell) return d.indexOf(w.cell) + w.from;
                    return d.split('\n').slice(0, w.line).reduce((n, l) => n + l.length + 1, 0) + w.from;
                }, where, doc);
                await page.evaluate((x) => { sourceEditor.focus(); sourceEditor.setSelectionRange(x, x); }, base);
            } else if (where.cell) {
                await page.evaluate((txt, off) => {
                    const td = [...document.querySelectorAll('#editor td')].find(c => c.textContent.trim() === txt);
                    const tn = document.createTreeWalker(td, NodeFilter.SHOW_TEXT).nextNode();
                    const r = document.createRange(); r.setStart(tn, off); r.collapse(true);
                    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
                    document.getElementById('editor').focus();
                }, where.cell, where.from);
            } else {
                const el = await page.$('#editor .block[data-model-index="' + where.line + '"]');
                await el.click(); await page.keyboard.press('Home');
                for (let i = 0; i < where.from; i++) await page.keyboard.press('ArrowRight');
            }
            await page.evaluate(() => { applyFormatting('link'); });
            await settled(page);
            let note = '';
            const open = await page.evaluate(() => { const m = document.getElementById('linkModal'); return !!m && !m.hidden; });
            if (open) {
                await page.focus('#linkModalHref');
                await page.keyboard.type('https://x.com');
                await page.keyboard.press('Enter');
                await settled(page);
            } else note = '(no dialog)';
            await page.keyboard.down('Control');
            await page.keyboard.press('KeyZ');
            await page.keyboard.up('Control');
            await settled(page);
            const undone = await saved();
            await page.keyboard.type('!');
            await settled(page);
            res[mode] = { undone, typed: await saved(), note };
        }
        const good = res.wysiwyg.undone === doc && res.source.undone === doc
            && res.wysiwyg.typed === wantTyped && res.source.typed === wantTyped;
        ok(good, label);
        if (VERBOSE || !good) {
            console.log('       P ' + res.wysiwyg.note + JSON.stringify(res.wysiwyg.undone) + '  !=' + JSON.stringify(res.wysiwyg.typed));
            console.log('       S ' + res.source.note + JSON.stringify(res.source.undone) + '  !=' + JSON.stringify(res.source.typed));
            console.log('       W ' + JSON.stringify(doc) + '  !=' + JSON.stringify(wantTyped));
        }
    }
});

// A link or picture and emphasis in the same paragraph: Preview shows them right, and typing
// in the paragraph saves the Markdown unchanged around the edit. Headless; presses keys.
//
// 2026-10-17: emphasis ran over the finished link HTML, so the underscore of target="_blank"
// opened an _italic_ later in the paragraph. Preview showed `blank">the docs`, and typing one
// letter in the paragraph saved "See [blank\">the docs](https://x.y/z) and _soft text.".
group('Emphasis beside a link', { height: 800 }, async ({ page, ok: assert }) => {
    // [markdown line, the text Preview should show]
    const cases = [
        ['See [the docs](https://x.y/z) and _soft_ text.', 'See the docs and soft text.'],
        ['See [the docs](https://x.y/z) and *soft* text.', 'See the docs and soft text.'],
        ['A [link](https://a.b/_x_/*y*) and __strong__ here.', 'A link and strong here.'],
        ['A [**bold** label](https://a.b) and _soft_ words.', 'A bold label and soft words.'],
        ['_A whole [linked](https://a.b) phrase_ in italics.', 'A whole linked phrase in italics.'],
        ['Two [one](https://a.b) and [two_too](https://c.d/e_f) with _it_ and ___both___.', 'Two one and two_too with it and both.'],
        ['An ![alt_with_underscores](https://img.example/p_q.png) and _soft_ end.', 'An and soft end.'],
        ['Code `a_b_c` and [x](https://y.z) and _soft_.', 'Code a_b_c and x and soft.']
    ];
    for (const [line, shown] of cases) {
        await page.evaluate((l) => {
            setSourceDocExt('md');
            if (state.mode !== 'preview') handleCommand('view_set:mode:preview');
            finishLoadContent('# Title\n\n' + l + '\n', false, false);
        }, line);
        await new Promise(r => setTimeout(r, 200));
        const got = await page.evaluate(() => {
            const b = [...document.querySelectorAll('#editor .block')].filter(x => x.innerText.trim())[1];
            return { text: b.innerText.replace(/\s+/g, ' ').trim(), links: [...b.querySelectorAll('a')].map(a => a.getAttribute('target') + '|' + a.getAttribute('href')) };
        });
        assert(got.text === shown && got.links.every(l => l.startsWith('_blank|http')),
            'shows ' + JSON.stringify(line) + ' as ' + JSON.stringify(got.text));
        // Type a letter at the end of the paragraph, as a writer would.
        const at = await page.evaluate(() => {
            const r = [...document.querySelectorAll('#editor .block')].filter(x => x.innerText.trim())[1].getBoundingClientRect();
            return { x: r.right - 3, y: r.top + r.height / 2 };
        });
        await page.mouse.click(at.x, at.y);
        await page.keyboard.press('End');
        await page.keyboard.type('Z');
        await new Promise(r => setTimeout(r, 250));
        const saved = await page.evaluate(() => DocumentModel.toMarkdown());
        assert(saved.includes(line + 'Z'), 'an edit keeps the Markdown (' + JSON.stringify(saved.split('\n')[2]) + ')');
    }
});

// Headless browser E2E for inline `code`, Add Link, partial block split,
// multi-block inline code, table cells, callouts, Source mode, and selection cache.
group('Code in a line', { pad: true, width: 1100, host: true }, async ({ page, ok: assert }) => {
    function same(msg, got, want) {
        assert(got === want, msg, 'got  ' + JSON.stringify(got) + '\n       want ' + JSON.stringify(want));
    }
    await sleep(450);

    const load = async (md) => {
        await page.evaluate((d) => {
            localStorage.clear();
            setSourceDocExt('md');
            handleCommand('view_set:mode:preview');
            loadMarkdownContent(d);
        }, md);
        await sleep(100);
    };
    const md = () => page.evaluate(() => getMarkdownContent(false));

    // Helper: select plain range [start, end) inside block index `bi` using real DOM Range + mouseup
    const selectBlockPlain = async (bi, start, end) => {
        const pt = await page.evaluate((idx, sOff, eOff) => {
            const blocks = document.querySelectorAll('#editor .block');
            const b = blocks[idx];
            if (!b) return null;
            const tw = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
            let n, count = 0, sn = null, so = 0, en = null, eo = 0, last = null;
            while ((n = tw.nextNode())) {
                last = n;
                const len = n.nodeValue.length;
                if (!sn && count + len >= sOff) { sn = n; so = sOff - count; }
                if (count + len >= eOff) { en = n; eo = eOff - count; break; }
                count += len;
            }
            if (!en && last) { en = last; eo = last.nodeValue.length; }
            const r = document.createRange();
            r.setStart(sn, Math.max(0, so));
            r.setEnd(en, Math.max(0, eo));
            const sel = getSelection();
            sel.removeAllRanges();
            sel.addRange(r);
            const rect = r.getBoundingClientRect();
            return { x: Math.min(rect.right - 2, rect.left + 12), y: rect.top + Math.min(10, rect.height / 2) };
        }, bi, start, end);
        // Trigger editor selection & popover via mousedown -> mouseup (real drag lifecycle)
        await page.evaluate((p) => {
            const ed = document.getElementById('editor');
            ed.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: p.x, clientY: p.y }));
            ed.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: p.x, clientY: p.y }));
        }, pt);
        await sleep(120);
    };

    // 1. Real README.md line 8 repro via the right-click menu's Inline Code (the host sends
    //    fmt:code; until 2026-11-21 this was the popover's More -> Code) + full selection
    //    preserved + toggle off
    const README_P = '**Privacy-first and completely free.** There are no accounts, no sign-ins, and no tracking or telemetry; it just opens straight into your document. TypoZen goes online only for things you turn on yourself: downloading an extension, or Smart Cast with your own Google Gemini key. Turn on neither and it makes no network request at all.';
    await load(README_P);
    const plainLen = await page.evaluate(() => document.querySelector('#editor .block').textContent.length);
    await selectBlockPlain(0, 0, plainLen);
    await page.waitForSelector('#selPop:not([hidden])', { timeout: 5000 });
    await page.evaluate(() => window.__host('fmt:code'));
    await sleep(100);
    same('1a README repro via Inline Code wraps opening **', await md(), '`' + README_P + '`');
    const selectedAfter = await page.evaluate(() => getSelection().toString());
    assert(selectedAfter.endsWith('at all.'), '1b selection after code wrap still includes "at all."', 'got ' + JSON.stringify(selectedAfter.slice(-20)));
    assert(selectedAfter === README_P, '1c full code span content is selected after wrap');

    // Second click toggles back off cleanly
    await page.evaluate(() => window.__host('fmt:code'));
    await sleep(100);
    same('1d second code toggle restores original bolded paragraph', await md(), README_P);

    // 2. End-bold mirror case
    await load('Hello **world**');
    await selectBlockPlain(0, 0, 11);
    await page.evaluate(() => window.__host('fmt:code'));
    await sleep(80);
    same('2 mirror end-bold includes closing **', await md(), '`Hello **world**`');

    // 3. Nested bold + link at start
    await load('**[Install](https://x.com)** (Recommended)');
    await selectBlockPlain(0, 0, 21);
    await page.evaluate(() => window.__host('fmt:code'));
    await sleep(80);
    same('3 nested bold+link swallows both markers', await md(), '` **[Install](https://x.com)** (Recommended)`'.replace('` ', '`'));

    // 4. Inner code spans
    await load('It opens `.md`, `.txt` and PDF');
    await selectBlockPlain(0, 0, 'It opens .md, .txt and PDF'.length);
    await page.evaluate(() => window.__host('fmt:code'));
    await sleep(80);
    same('4 existing code spans merge cleanly', await md(), '`It opens .md, .txt and PDF`');

    // 5. List item with leading bold
    await load('- **Bold** and rest');
    await selectBlockPlain(0, 0, 'Bold and rest'.length);
    await page.evaluate(() => window.__host('fmt:code'));
    await sleep(80);
    same('5 list item keeps bullet prefix and wraps opening **', await md(), '- `**Bold** and rest`');

    // 6. Single table cell code format
    await load('| **bold** rest | b |\n|---|---|\n| c | d |');
    await page.evaluate(() => {
        const th = document.querySelector('#editor .block th');
        const tw = document.createTreeWalker(th, NodeFilter.SHOW_TEXT);
        const first = tw.nextNode();
        let last = first, n; while ((n = tw.nextNode())) last = n;
        const r = document.createRange();
        r.setStart(first, 0);
        r.setEnd(last, last.nodeValue.length);
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
        const ed = document.getElementById('editor');
        ed.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        ed.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    await sleep(100);
    await page.evaluate(() => window.__host('fmt:code'));
    await sleep(80);
    same('6 table single-cell code keeps table structure intact', await md(), '| `**bold** rest` | b |\n|---|---|\n| c | d |');

    // 7. Callout header protected
    await load('> [!NOTE] My Note');
    await selectBlockPlain(0, 0, 7);
    await page.evaluate(() => window.__host('fmt:code'));
    await sleep(80);
    same('7 callout header stays untouched by code format', await md(), '> [!NOTE] My Note');

    // 8. Add Link via modal over bold, existing link, and code span
    await load('**word**');
    await selectBlockPlain(0, 0, 4);
    await page.evaluate(() => window.__host('fmt:link'));   // the right-click menu's Link... (and Ctrl+K)
    await page.waitForSelector('#linkModal:not([hidden])', { timeout: 5000 });
    await page.type('#linkModalHref', 'https://x.com');
    await page.click('#linkModalOk');
    await sleep(100);
    same('8a Add Link inside bold keeps ** outside', await md(), '**[word](https://x.com)**');

    await load('**[here](https://old.com)**');
    await selectBlockPlain(0, 0, 4);
    await page.evaluate(() => applyLinkAdd('here', 'https://new.com'));
    await sleep(80);
    same('8b Add Link replacing existing link avoids nested [[...]]', await md(), '**[here](https://new.com)**');

    await load('use `code` here');
    await selectBlockPlain(0, 4, 8);
    await page.evaluate(() => applyLinkAdd('code', 'https://x.com'));
    await sleep(80);
    same('8c Add Link over code span produces clean link', await md(), 'use [code](https://x.com) here');

    // 9. Partial selection inside a paragraph formats the whole block as H2 (never splits mid-line)
    await load('**Privacy-first** and completely free.');
    await selectBlockPlain(0, 0, 'Privacy-first and'.length);
    await page.evaluate(() => window.__host('fmt:h2'));
    await sleep(80);
    same('9 partial selection + H2 formats the whole block and keeps inline bold intact', await md(), '## **Privacy-first** and completely free.');

    // 10. Multi-block partial code across two lines
    await load('Intro **bold** rest\nsecond line tail');
    await page.evaluate(() => {
        const blocks = document.querySelectorAll('#editor .block');
        const b0 = blocks[0], b1 = blocks[1];
        const tw0 = document.createTreeWalker(b0, NodeFilter.SHOW_TEXT);
        let t0; while ((t0 = tw0.nextNode()) && t0.nodeValue.indexOf('bold') < 0) {}
        const t1 = document.createTreeWalker(b1, NodeFilter.SHOW_TEXT).nextNode();
        const r = document.createRange();
        r.setStart(t0, 0);
        r.setEnd(t1, 'second line'.length);
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
        const ed = document.getElementById('editor');
        ed.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        ed.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    await sleep(100);
    await page.evaluate(() => window.__host('fmt:code'));
    await sleep(100);
    same('10 multi-block partial code formats partial bold + partial second line', await md(), 'Intro `**bold** rest`\n`second line` tail');

    // 11. Source mode: literal * offset, around code toggle-off, multi-span code merge
    await load('2 * 3 and **six**');
    await page.evaluate(() => handleCommand('view_set:mode:source'));
    await sleep(250);
    await page.evaluate(() => {
        const se = sourceEditor;
        const a = se.value.indexOf('six');
        se.focus();
        se.setSelectionRange(a, a + 3);
    });
    await sleep(40);
    await page.evaluate(() => window.__host('fmt:bold'));
    await sleep(80);
    same('11a Source partial bold with literal * toggles **six** off', await page.evaluate(() => sourceEditor.value), '2 * 3 and six');

    await load('say `foo` now');
    await page.evaluate(() => handleCommand('view_set:mode:source'));
    await sleep(250);
    await page.evaluate(() => {
        const se = sourceEditor;
        const a = se.value.indexOf('foo');
        se.focus();
        se.setSelectionRange(a, a + 3);
    });
    await sleep(40);
    await page.evaluate(() => window.__host('fmt:code'));
    await sleep(80);
    same('11b Source around code toggle-off strips surrounding backticks', await page.evaluate(() => sourceEditor.value), 'say foo now');

    await load('`a` and `b`');
    await page.evaluate(() => handleCommand('view_set:mode:source'));
    await sleep(250);
    await page.evaluate(() => {
        const se = sourceEditor;
        se.focus();
        se.setSelectionRange(0, se.value.length);
    });
    await sleep(40);
    await page.evaluate(() => window.__host('fmt:code'));
    await sleep(80);
    same('11c Source multi-code-span merges cleanly', await page.evaluate(() => sourceEditor.value), '`a and b`');

    // 12. Stale _inlineSelCache cleared on click away (collapsed caret in another block)
    await load('First block\n\nSecond block');
    await selectBlockPlain(0, 0, 5);
    // Click inside block 2 (collapsed), to the right of the formatting pop-up that hangs under
    // "First": it covers the start of that line.
    const b2Pt = await page.evaluate(() => {
        const blocks = document.querySelectorAll('#editor .block');
        const r = blocks[2].getBoundingClientRect();
        return { x: document.getElementById('selPop').getBoundingClientRect().right + 20, y: r.top + r.height / 2 };
    });
    await page.mouse.click(b2Pt.x, b2Pt.y);
    await sleep(80);
    await page.evaluate(() => window.__host('fmt:code'));
    await sleep(80);
    const after12 = await md();
    assert(after12.startsWith('First block\n\n'), '12 stale _inlineSelCache does not format First block after clicking Second block', 'got ' + JSON.stringify(after12));
});

await finish();
