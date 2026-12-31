/**
 * The worst keys, in seconds: every build presses these.
 */
import { group, finish, sleep, here } from './page-suite.mjs';
import { KEYBOARD } from './settle.mjs';

// The keys that have done the most damage, pressed for real, as fast as they can be. Part of the
// build's 25-second budget (run-gate.mjs --quick), so it waits for the page to answer rather than for
// fixed times. Random editing (edit-fuzz-all.mjs) finds the rest.
group('The worst keys', { width: 1100, host: true }, async ({ page, ok, same }) => {
    const started = Date.now();

    // [what it guards, document, word to click, click after it?, keys, what must be saved]
    const CODE = 'A\n\n```js\nline1\nline2\n```\n\nZ';
    const TABLE = 'A\n\n| h1 | h2 |\n|---|---|\n| c1 | c2 |\n\nZ';
    const OL = 'A\n\n1. one\n2. two\n3. three';
    const WRAP = 'A\n\nThis is **very important\nand continues here** in it.\n\nZ';
    const CASES = [
        ['Enter keeps marks after the caret', 'A\n\nalpha **bold** *it* `co` omega', 'alpha', true, ['Enter'], 'A\n\nalpha\n **bold** *it* `co` omega'],
        ['Enter keeps a link address', 'A\n\nalpha [t](https://e.com/p) omega', 'alpha', true, ['Enter'], 'A\n\nalpha\n [t](https://e.com/p) omega'],
        ['Enter keeps an image', 'A\n\nalpha ![p](a.png) omega', 'alpha', true, ['Enter'], 'A\n\nalpha\n ![p](a.png) omega'],
        ['Enter at line start keeps a heading', 'A\n\n# Head', 'Head', false, ['Enter'], 'A\n\n\n# Head'],
        ['a rule just typed, Enter', 'Text', 'Text', true, ['Enter', '-', '-', '-', 'Enter', 'x'], 'Text\n---\nx'],
        ['a callout just typed, Enter', 'Text', 'Text', true, ['Enter', '>', 'Space', '[', '!', 'N', 'O', 'T', 'E', ']', 'Enter', 'x'], 'Text\n> [!NOTE]\n> x'],
        ['a code fence just typed, Enter', 'Text', 'Text', true, ['Enter', '`', '`', '`', 'j', 's', 'Enter', 'x'], 'Text\n```js\nx'],
        ['Enter at line start keeps a quote', 'A\n\n> Quote', 'Quote', false, ['Enter'], 'A\n\n\n> Quote'],
        // Since 0.21.0 the new line stays in the quote, as in a list (Ed, 2026-11-21).
        ['Enter in a quote keeps the next line', 'A\n\n> one\n> two', 'one', true, ['Enter', 'Y'], 'A\n\n> one\n> Y\n> two'],
        ['Enter in code is a line of code', CODE, 'line1', true, ['Enter', 'Y'], 'A\n\n```js\nline1\nY\nline2\n```\n\nZ'],
        // Enter goes down a column and never splits the table (Ed, 2026-12-09; it did nothing before).
        ['Enter in a table goes down, the table whole', TABLE.replace('| c1 | c2 |', '| c1 | c2 |\n| c3 | c4 |'), 'c1', true, ['Enter', 'Y'],
            TABLE.replace('| c1 | c2 |', '| c1 | c2 |\n| c3Y | c4 |')],
        ['Enter renumbers the list', OL, 'one', true, ['Enter', 'Y'], 'A\n\n1. one\n2. Y\n3. two\n4. three'],
        ['Enter at a task start: next letter lands', 'A\n\n- [x] Item', 'Item', false, ['Enter', 'Y'], 'A\n\n- [ ] \n- [x] YItem'],
        ['Backspace twice keeps a callout body', 'A\n\n> [!NOTE]\n> Body text.', 'Body', false, ['Home', 'Backspace', 'Backspace'], 'A\n\n> [!NOTE]Body text.'],
        ['Backspace stops at a code block', 'A\n\n```\nx\n```\n\nZ', 'Z', false, ['Backspace', 'Backspace'], 'A\n\n```\nx\n```\nZ'],
        ['Delete stops at a code block', 'A\n\n```\nx\n```', 'A', true, ['Delete', 'Delete'], 'A\n```\nx\n```'],
        ['Delete stops at a table', TABLE, 'A', true, ['Delete', 'Delete'], 'A\n| h1 | h2 |\n|---|---|\n| c1 | c2 |\n\nZ'],
        ['a table edit changes that cell', TABLE, 'c1', true, ['x'], 'A\n\n| h1 | h2 |\n|---|---|\n| c1x | c2 |\n\nZ'],
        ['Undo at the start of a cell: the next letter lands', TABLE, 'c2', false, ['Q', 'UNDO', 'Y'], TABLE.replace('c2', 'Yc2')],
        ['ArrowDown off the last row types under the table', '| h1 | h2 |\n|---|---|\n| c1 | c2 |', 'c1', true, ['ArrowDown', 'Y'], '| h1 | h2 |\n|---|---|\n| c1 | c2 |\nY'],
        ['typing keeps a titled link', 'A\n\nalpha [t](https://e.com "T") omega', 'alpha', true, ['Q'], 'A\n\nalphaQ [t](https://e.com "T") omega'],
        ['typing keeps a titled image', 'A\n\nalpha ![p](a.png "T") omega', 'alpha', true, ['Q'], 'A\n\nalphaQ ![p](a.png "T") omega'],
        ['typing keeps a list marker', 'A\n\n   * item', 'item', true, ['x'], 'A\n\n   * itemx'],
        ['every key on the keyboard, Tab and Space, on a new line', 'A', 'A', true, ['Enter', KEYBOARD, 'Tab', KEYBOARD + ' ' + KEYBOARD, 'Enter', 'x'], 'A\n' + KEYBOARD + '\t' + KEYBOARD + ' ' + KEYBOARD + '\nx'],
        ['every key on the keyboard, in code', CODE, 'line1', true, [KEYBOARD, 'Tab', 'Space', 'x'], CODE.replace('line1', () => 'line1' + KEYBOARD + '\t x')],
        ['every key on the keyboard, in a table', TABLE, 'c1', true, [KEYBOARD + ' x'], TABLE.replace('c1', () => 'c1' + KEYBOARD.replace('|', '\\|') + ' x')],
        ['every key on the keyboard, in a list', 'A', 'A', true, ['Enter', '- ' + KEYBOARD + ' ' + KEYBOARD, 'Enter', 'x'], 'A\n- ' + KEYBOARD + ' ' + KEYBOARD + '\n- x'],
        ['typing keeps a decimal', 'A\n\n0.48s of spread', 'spread', true, ['x'], 'A\n\n0.48s of spreadx'],
        ['typing in wrapped bold saves as written', WRAP, 'important', true, ['x'], 'A\n\nThis is **very importantx\nand continues here** in it.\n\nZ'],
        ['Undo takes back Enter in code', CODE, 'line1', true, ['Enter', 'UNDO'], CODE],
    ];
    const md = () => page.evaluate(() => getMarkdownContent(false));
    // The saved text once it is what we want and has stayed so. A first key on a cold page can
    // take well over 100 ms to show, so holding still briefly proves nothing: only a wrong
    // answer waits the whole limit, and a right one returns at once.
    const answer = async (want) => {
        let last = await md();
        for (let i = 0; i < 50; i++) {
            if (last === want) {
                await sleep(30);
                const again = await md();
                if (again === want) return again;
                last = again;
                continue;
            }
            await sleep(30);
            last = await md();
        }
        return last;
    };
    // The caret is exactly where the click aimed: at the word's start, or just after it. Being
    // somewhere in its text node is not enough -- on 2026-12-14 a click landed after the space
    // that follows "alpha", passed that looser check, and Enter split the line one character late.
    const caretAt = (w, e) => {
        const s = getSelection();
        if (!s || !s.isCollapsed || !s.anchorNode || s.anchorNode.nodeType !== 3) return false;
        const i = s.anchorNode.nodeValue.indexOf(w);
        return i >= 0 && s.anchorOffset === i + (e ? w.length : 0);
    };
    for (const [name, doc, word, after, keys, want] of CASES) {
        await page.evaluate((d) => { localStorage.clear(); handleCommand('view_set:mode:preview'); loadMarkdownContent(d); }, doc);
        // The app's deferred focus after a load can take the caret back from a click made too
        // soon, so the check is that the caret is in the word and has stayed there: no fixed wait
        // is long enough on a busy machine.
        let inWord = false;
        for (let tries = 0; tries < 12 && !inWord; tries++) {
            const pt = await page.evaluate((w, e) => {
                const tw = document.createTreeWalker(document.getElementById('editor'), NodeFilter.SHOW_TEXT);
                let t; while ((t = tw.nextNode()) && t.nodeValue.indexOf(w) < 0) {}
                if (!t) return null;
                const at = t.nodeValue.indexOf(w) + (e ? w.length : 0);
                const r = document.createRange(); r.setStart(t, at); r.setEnd(t, at);
                const b = r.getBoundingClientRect(); return { x: b.left + (e ? 0 : 1), y: b.top + b.height / 2 };
            }, word, after);
            if (!pt) break;
            await page.mouse.click(pt.x, pt.y);
            await sleep(60);
            inWord = await page.evaluate(caretAt, word, after);
            if (inWord) {
                await sleep(40);
                inWord = await page.evaluate(caretAt, word, after);
            }
        }
        if (!inWord) { ok(false, name + ': could not put the caret in "' + word + '"'); continue; }
        for (const k of keys) {
            if (k === 'UNDO') { await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control'); }
            else if (/^[A-Z][a-z]\w+$/.test(k)) await page.keyboard.press(k);
            else await page.keyboard.type(k);
            await sleep(25);
        }
        const got = await answer(want);
        same(name, got, want);
    }

    // Spaces: a letter typed, and one deleted, at every place in lines full of them. The line changes by that one character, in the
    // file and on screen. They were lost some way or other every month, in a place that no case above was about (2026-12-29).
    const SPACED = ['  a  b  ', '**a  b**  c', 'x `a  b` y', '[a  b](u.md)  c', '- [ ] a  b', '- a  b', '1. a  b', '> a  b', '## a  b', '| a  b | `c  d` |\n| --- | --- |'];
    const wrong = []; let tried = 0;
    for (const line of SPACED) {
        const put = (at) => page.evaluate((l, o) => {
            loadMarkdownContent('A\n\n' + l + '\n\nZ');
            const el = editor.querySelector('.block[data-model-index="2"]'), p = pointForOffset(el, o);
            keyboardToText(); selectPoint(p.node, p.offset);
            return { shown: el.textContent, at: currentSelection().f };
        }, line, at);
        const length = (await put(0)).shown.length;
        for (let at = 0; at <= length; at++) {
            for (const key of ['q', 'Backspace']) {
                const was = await put(at);
                const want = key === 'q' ? was.shown.slice(0, at) + 'q' + was.shown.slice(at) : was.shown.slice(0, at - 1) + was.shown.slice(at);
                if (was.at.index !== 2 || was.at.offset !== at || want === was.shown || (key !== 'q' && !/[^\n]/.test(was.shown[at - 1] || '\n'))) continue;
                // A cell keeps no space at its ends, as Markdown has it, and there is no place between two cells.
                if (line[0] === '|' && (/\n | (?:\n|$)/.test(want) || (key === 'q' && !/[^\n]/.test((was.shown[at - 1] || '\n') + (was.shown[at] || '\n'))))) continue;
                tried++;
                await page.keyboard.press(key);
                const now = await page.evaluate(() => new Promise(r => requestAnimationFrame(() => r({
                    raw: DocumentModel.blocks[2].raw, shown: editor.querySelector('.block[data-model-index="2"]').textContent, saved: drawnOffPage(DocumentModel.blocks[2].raw).textContent }))));
                // Spaces after a marker are in the file as typed; Markdown draws a line without them.
                const mark = (/^(?:- \[ \] |- |1\. |> |## )/.exec(line) || [''])[0];
                if (now.shown !== want || (mark ? now.raw !== mark + want : now.saved !== want)) wrong.push(JSON.stringify(line) + ' at ' + at + ', ' + key + ': ' + JSON.stringify(now.raw));
            }
        }
    }
    // And every part of such a line that can be selected: as Markdown it draws those very characters. Copy, cut and a delete that
    // ends in another line are made of it; without it, they fall back to bare words.
    const parts = await page.evaluate((lines) => {
        const out = [];
        for (const raw of lines) {
            const shown = drawnOffPage(raw).textContent;
            for (let from = 0; from < shown.length; from++) for (let to = from + 1; to <= shown.length; to++) {
                const md = partialLineMarkdown(raw, from, to);
                if (md == null || drawnOffPage(md).textContent !== shown.slice(from, to)) out.push(JSON.stringify(raw) + ' ' + from + '-' + to + ': ' + JSON.stringify(md));
            }
        }
        return out;
    }, ['   see [guide](http://a.b/c) and  more', '\tin  **bo  ld**', 'Run `npm run  build` now', '[the user guide](u.md)  x', '  a  b  ']);
    // Which side of a picture: characters cannot say it, and what forgot it took the picture, or typed before it (2026-12-29).
    // Every place of these lines, there and back through the file as a change of view or tab carries it; then a callout.
    const sides = await page.evaluate((lines) => {
        const out = [];
        for (const raw of lines) {
            loadMarkdownContent('A\n\n' + raw + '\n\nZ');
            const el = editor.querySelector('.block[data-model-index="2"]'), runs = visibleRunsOfRaw(raw, 2), walk = document.createTreeWalker(el, 5);
            for (let n = walk.nextNode(); n; n = walk.nextNode()) {
                const img = n.nodeName === 'IMG', i = img ? Array.prototype.indexOf.call(n.parentNode.childNodes, n) : 0;
                if (!img && (n.nodeType !== 3 || /^(TABLE|THEAD|TBODY|TR)$/.test(n.parentNode.nodeName))) continue;
                for (let k = 0; k <= (img ? 1 : n.length); k++) {
                    const p = pointInLine(img ? n.parentNode : n, i + k), back = visibleOffsetOfRaw(runs, rawOffsetOfVisible(runs, p.offset, p.pics));
                    if (back.off !== p.offset || back.pics !== p.pics) out.push(raw + ' ' + p.offset + '/' + p.pics + ' came back ' + back.off + '/' + back.pics);
                }
            }
        }
        loadMarkdownContent('A\n\n![](p.png)words\n\nZ');
        placeSelection({ index: 2, offset: 0, pics: 1 }, { index: 2, offset: 5, pics: 1 });
        applyFormatting('callout:NOTE');
        const s = currentSelection();
        if (s.a.pics !== 1 || s.f.pics !== 1) out.push('a callout took the picture into the selection');
        return out;
    }, ['![](p.png)', 'words ![](p.png)', '![](p.png)words', '**a** ![](p.png)![](q.png)**b**', '- li ![x](p.png) st', '| a ![](p.png) | b |\n| --- | --- |\n| ![](q.png)c | d |']);
    ok(!sides.length, 'a place keeps its side of a picture', sides.slice(0, 6).join('; '));
    // A highlight goes with its words when Enter splits the line, the same word on both halves or not, and Undo brings it back (2026-12-29).
    for (const [line, word, at] of [['one plan late, two plan more', 'plan', 14], ['Hello world foo bar', 'foo', 5],
        ['A paragraph long enough that its first half alone is taken for the whole line when marks are looked up, and then the words marked', 'marked', 103]]) {
        const said = [];
        const mark = () => page.evaluate(() => { settleMarks(); const m = _marks[0]; return m.block < 0 ? 'no line' : m.block + ' ' + visibleTextOfModelLine(m.block).slice(m.s, m.e); });
        await page.evaluate((l, w, o) => {
            loadMarkdownContent('A\n\n' + l + '\n\nZ');
            const s = l.lastIndexOf(w);
            _marks = [{ block: 2, named: false, fp: markFingerprint(l), name: w, s: s, e: s + w.length, note: '' }];
            keyboardToText(); placeCaret({ line: 2, offset: o });
        }, line, word, at);
        await page.keyboard.press('Enter'); said.push(await mark());
        await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control'); said.push(await mark());
        same('a highlight through Enter and Undo: ' + word, said.join(', '), '3 ' + word + ', 2 ' + word);
    }
    ok(!parts.length, 'every part of a line with spaces is itself as Markdown', parts.length + ' are not: ' + parts.slice(0, 6).join('; '));
    ok(tried > 70 && !wrong.length, tried + ' keys beside spaces changed that one character', wrong.length + ' did not: ' + wrong.slice(0, 6).join('; '));

    // Rich paste (Word, Google Docs, Excel, multiline HTML in a table cell, paste over a selected picture).
    const richCases = [
        ['paste Word fragment', 'A\n\n\n\nZ', 2, '<p class="MsoListParagraph"><b>Bold</b> item</p>', 'Bold item', 'A\n\n**Bold** item\n\nZ'],
        ['paste Google Docs fragment', 'A\n\n\n\nZ', 2, '<b style="font-weight:normal"><span>plain </span><span style="font-weight:700">bold</span></b>', 'plain bold', 'A\n\nplain **bold**\n\nZ'],
        ['paste Excel table fragment', 'A\n\n\n\nZ', 2, '<table><tr><td>A</td><td>B</td></tr><tr><td>1</td><td>2</td></tr></table>', 'A\tB\n1\t2', 'A\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\nZ'],
    ];
    for (const [label, doc, line, html, plain, want] of richCases) {
        const got = await page.evaluate((d, idx, h, p) => {
            loadMarkdownContent(d);
            keyboardToText(); placeCaret({ line: idx, offset: 0 });
            pasteLikeCtrlV(h, p);
            return getMarkdownContent(false);
        }, doc, line, html, plain);
        same(label, got, want);
    }
    const cellPaste = await page.evaluate(() => {
        loadMarkdownContent('A\n\n| h1 | h2 |\n|---|---|\n| c1 | c2 |\n\nZ');
        const cell = editor.querySelector('.block[data-model-index="2"] td');
        keyboardToText(); selectPoint(cell, cell.childNodes.length);
        pasteLikeCtrlV('<p><strong>Keep</strong></p><p>line</p>', 'Keep\nline');
        return DocumentModel.blocks[2].raw;
    });
    ok(/\*\*Keep\*\*/.test(cellPaste) && /line/.test(cellPaste) && cellPaste.split('\n').length === 3,
        'multiline rich HTML pasted into table cell keeps bold and stays flattened', JSON.stringify(cellPaste));
    const cellTablePaste = await page.evaluate(() => {
        loadMarkdownContent('A\n\n| h1 | h2 |\n|---|---|\n| c1 | c2 |\n\nZ');
        const cell = editor.querySelector('.block[data-model-index="2"] td');
        keyboardToText(); selectPoint(cell, cell.childNodes.length);
        pasteLikeCtrlV('<table><tr><td><b>A</b></td><td>B</td></tr></table>', 'A\tB');
        return DocumentModel.blocks[2].raw;
    });
    ok(cellTablePaste.split('\n').length === 3
        && cellTablePaste.split('\n').every(l => (l.match(/(?<!\\)\|/g) || []).length === 3)
        && cellTablePaste.includes('A') && cellTablePaste.includes('B'),
        'HTML table pasted into table cell does not break columns', JSON.stringify(cellTablePaste));
    const picPaste = await page.evaluate(() => {
        loadMarkdownContent('A\n\n![p](a.png)\n\nZ');
        keyboardToText();
        placeSelection({ index: 2, offset: 0, pics: 0 }, { index: 2, offset: 0, pics: 1 });
        pasteLikeCtrlV('', 'REPLACED');
        return getMarkdownContent(false);
    });
    same('paste over a selected picture replaces it', picPaste, 'A\n\nREPLACED\n\nZ');

    // Fault 9: a year/number at the start of a paragraph is kept when pasted into a table cell.
    const cellYearPaste = await page.evaluate(() => {
        loadMarkdownContent('A\n\n| h1 | h2 |\n|---|---|\n| c1 | c2 |\n\nZ');
        const cell = editor.querySelector('.block[data-model-index="2"] td');
        keyboardToText(); selectPoint(cell, cell.childNodes.length);
        pasteLikeCtrlV('<p>1984. The year it began</p><p>Second</p>', '1984. The year it began\nSecond');
        return DocumentModel.blocks[2].raw;
    });
    ok(/1984\. The year it began/.test(cellYearPaste) && /Second/.test(cellYearPaste) && cellYearPaste.split('\n').length === 3,
        'table-cell paste keeps leading year/number (1984.)', JSON.stringify(cellYearPaste));

    // Audit 0.41.9 speed regression: Ctrl+I on a ~123,000-char paragraph with 4,000 bold + 4,000 italic words stays linear.
    const speedRes = await page.evaluate(() => {
        const para = Array.from({ length: 4000 }, (_, i) => '**b' + i + '** *i' + i + '* plain').join(' ');
        const t0 = performance.now();
        const out = applyInlineFormatToRaw(para, 10, 200, 'italic');
        const ms = performance.now() - t0;
        return { len: para.length, ms: Math.round(ms * 10) / 10, hasOut: typeof out === 'string', hasEnd: !!(out && out.includes('b3999') && out.includes('i3999')) };
    });
    ok(speedRes.hasOut && speedRes.hasEnd && speedRes.ms < 250,
        'inline format on ' + speedRes.len + '-char heavily formatted paragraph stays fast (' + speedRes.ms + ' ms)',
        JSON.stringify(speedRes));

    // Audit 0.41.10 speed regression: ArrowDown in a ~30,000-char heavily formatted paragraph stays fast.
    await page.setViewport({ width: 900, height: 600 });
    await page.evaluate(() => {
        const para = Array.from({ length: 1000 }, (_, i) => '**b' + i + '** *i' + i + '* `c' + i + '` plain').join(' ');
        handleCommand('view_set:mode:preview');
        handleCommand('view_set:layout:scroll');
        loadMarkdownContent(para);
        keyboardToText();
        placeCaret({ line: 0, offset: 0 });
    });
    await sleep(50);
    const downTimes = [];
    let downMoved = false;
    for (let i = 0; i < 9; i++) {
        const before = await page.evaluate(() => { const s = window.getSelection(); return s.focusOffset + ':' + (s.focusNode && s.focusNode.textContent || '').slice(0, 12); });
        const t0 = performance.now();
        await page.keyboard.press('ArrowDown');
        const dt = performance.now() - t0;
        const after = await page.evaluate(() => { const s = window.getSelection(); return s.focusOffset + ':' + (s.focusNode && s.focusNode.textContent || '').slice(0, 12); });
        if (after !== before) downMoved = true;
        downTimes.push(Math.round(dt * 10) / 10);
    }
    const downMedian = downTimes.slice().sort((a, b) => a - b)[4];
    ok(downMoved && downMedian < 120 && downTimes[0] < 350,
        'ArrowDown in ~30k-char heavily formatted paragraph stays fast (first ' + downTimes[0] + ' ms, median ' + downMedian + ' ms)',
        'times=' + JSON.stringify(downTimes) + ' moved=' + downMoved);
});

await finish();
