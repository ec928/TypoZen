/**
 * Callouts, and marks in the text (page-suite.mjs).
 */
import path from 'path';
import { group, finish, here, sleep } from './page-suite.mjs';
import { settled } from './settle.mjs';
import { layoutCmd } from './layouts.mjs';

// Format > Callout and Format > Normal text, in Preview and Source.
//
// The rules are in 05f-format.js above calloutPlan (Ed approved 2026-11-21): a header above
// the selected lines and "> " on each; ">" for a blank line inside; a blank line before
// the header inside a quote and after the box when text follows; another type retypes
// the header; the same type takes the box apart and keeps a title. Each case checks the
// whole saved file, so "nothing else changed" is checked too.
group('Making a callout', { width: 1400 }, async ({ page, same }) => {
    const saved = () => page.evaluate(() => (state.mode === 'source' ? sourceEditor.value : getMarkdownContent(false)));
    const load = async (md, mode) => {
        await page.evaluate((m) => { try { setSourceDocExt('md'); } catch (e) {} loadMarkdownContent(m); }, md);
        await page.evaluate((m) => handleCommand('view_set:mode:' + m), mode || 'wysiwyg');
        await settled(page);
    };
    // The host's path for a menu or toolbar click: freeze the selection, then format.
    const fmt = async (t) => { await page.evaluate((x) => { applyFormatting(x); }, t); await settled(page); };
    const clickLine = async (i) => {
        const el = await page.$('#editor .block[data-model-index="' + i + '"]');
        await el.click();
    };
    // Select lines a..b as a writer would: click the first, Shift+click the last.
    // (Not Shift+ArrowDown: the caret steps over blank lines, so a count of presses does
    // not say which line it reaches.)
    const selectLines = async (a, b) => {
        await clickLine(a);
        await page.keyboard.press('Home');
        const el = await page.$('#editor .block[data-model-index="' + b + '"]');
        const box = await el.boundingBox();
        await page.keyboard.down('Shift');
        await page.mouse.click(box.x + box.width - 4, box.y + box.height / 2);
        await page.keyboard.up('Shift');
    };
    const srcSelect = async (from, to) => {
        await page.evaluate((f, t) => { sourceEditor.focus(); sourceEditor.setSelectionRange(f, t); }, from, to);
    };

    console.log('\n=== Preview: making a callout ===');
    await load('Intro.\n\nSome text.\n\nOutro.');
    await clickLine(2); await fmt('callout:note');
    same('a line becomes the body under a header', await saved(), 'Intro.\n\n> [!NOTE]\n> Some text.\n\nOutro.');
    same('Undo puts the line back', await page.evaluate(() => { HistoryManager.undo(); return getMarkdownContent(false); }), 'Intro.\n\nSome text.\n\nOutro.');

    await load('One\n\nTwo\nThree\n\nAfter');
    await selectLines(0, 3); await fmt('callout:tip');
    same('three lines with a blank between: one box, the blank becomes ">"', await saved(),
        '> [!TIP]\n> One\n>\n> Two\n> Three\n\nAfter');

    await load('Para\nNext line');
    await clickLine(0); await fmt('callout:warning');
    same('text right after the box gets a blank line before it', await saved(), '> [!WARNING]\n> Para\n\nNext line');

    await load('> q1\n> q2\n> q3');
    await clickLine(1); await fmt('callout:important');
    same('inside a quote: a blank line first, and after, so the box stands alone', await saved(),
        '> q1\n\n> [!IMPORTANT]\n> q2\n\n> q3');

    await load('Top\n\n\nBottom');
    await clickLine(1); await fmt('callout:caution');
    same('an empty line is replaced by a header and an empty body line', await saved(), 'Top\n> [!CAUTION]\n> \n\nBottom');
    await page.keyboard.type('Typed');
    await settled(page);
    same('and typing goes into the box', await saved(), 'Top\n> [!CAUTION]\n> Typed\n\nBottom');

    await load('- item one\n## A heading');
    await selectLines(0, 1); await fmt('callout:note');
    same('lists and headings go in as they are', await saved(), '> [!NOTE]\n> - item one\n> ## A heading');

    console.log('\n=== Preview: changing and removing ===');
    await load('> [!NOTE] My title\n> Body\n\nAfter');
    await clickLine(1); await fmt('callout:warning');
    same('another type changes the header and keeps the title', await saved(), '> [!WARNING] My title\n> Body\n\nAfter');
    await clickLine(1); await fmt('callout:warning');
    same('its own type takes the box apart and keeps the title as a line', await saved(), 'My title\nBody\n\nAfter');

    await load('> [!TIP]\n> a\n>\n> b\nafter');
    await clickLine(0); await fmt('callout:tip');
    same('from the header line too; the ">" line becomes blank', await saved(), 'a\n\nb\nafter');

    console.log('\n=== Preview: refused ===');
    await load('Text\n```js\nx = 1\n```\nMore');
    await selectLines(0, 2); const before = await saved(); await fmt('callout:note');
    same('a code block in the selection refuses the whole command', await saved(), before);
    await load('Above\n| a | b |\n| - | - |\n| 1 | 2 |');
    await selectLines(0, 1); await fmt('callout:note');
    same('a table in the selection refuses it', await saved(), 'Above\n| a | b |\n| - | - |\n| 1 | 2 |');

    console.log('\n=== Preview: Normal text ===');
    await load('## Head\n- item\n- [ ] task\n> quote\n  indented plain\n1. num');
    await selectLines(0, 5); await fmt('para');
    same('heading, list, task, quote and numbered lose their marker; plain keeps its indent', await saved(),
        'Head\nitem\ntask\nquote\n  indented plain\nnum');
    await load('> [!NOTE]\n> Body');
    await clickLine(0); await fmt('para');
    same('Normal text leaves a callout header alone', await saved(), '> [!NOTE]\n> Body');

    console.log('\n=== the ticks: what the line at the caret is ===');
    await load('> [!TIP]\n> Body\n## H\n- l\nplain');
    const st = async (i) => { await clickLine(i); return page.evaluate(() => JSON.stringify(formatStateAtCaret())); };
    same('callout body', await st(1), '{"block":"quote","callout":"tip"}');
    same('heading', await st(2), '{"block":"h2","callout":null}');
    same('list', await st(3), '{"block":"list","callout":null}');
    same('plain', await st(4), '{"block":"para","callout":null}');

    console.log('\n=== Source ===');
    await load('Intro.\nSome text.\nOutro.', 'source');
    await srcSelect(7, 7); await fmt('callout:note');
    same('Source: a line becomes a box, text after gets its blank line', await saved(),
        'Intro.\n> [!NOTE]\n> Some text.\n\nOutro.');
    await srcSelect(20, 20); await fmt('callout:note');
    same('Source: the same type takes it apart', await saved(), 'Intro.\nSome text.\n\nOutro.');
    await load('a\nb\nc', 'source');
    await srcSelect(0, 4); await fmt('callout:tip');
    same('Source: a selection ending at the start of a line leaves that line out', await saved(), '> [!TIP]\n> a\n> b\n\nc');

    console.log('\n=== a code file takes no Markdown formatting ===');
    await load('int x = 1;\nint y = 2;', 'source');
    await page.evaluate(() => setSourceDocExt('cs'));
    await srcSelect(0, 0); await fmt('h2'); await fmt('callout:note'); await fmt('bold');
    same('H2, Callout and Bold change nothing in a .cs file', await saved(), 'int x = 1;\nint y = 2;');
    await page.evaluate(() => setSourceDocExt('md'));

    console.log('\n=== a long document: the edit lands on its line, the rest is untouched ===');
    const lines = [];
    for (let i = 0; i < 3000; i++) lines.push('Line ' + i + ' of the long file.');
    const big = lines.join('\n');
    await load(big);
    const mounted = await page.evaluate(() => document.querySelectorAll('#editor .block').length);
    same('premise: only part of the document is mounted', mounted < 3000, true);
    await page.evaluate(() => ensureModelBlockVisible(2000, { topPad: 48 }));
    await settled(page);
    await clickLine(2000); await fmt('callout:note');
    const want = lines.slice(0, 2000).concat(['> [!NOTE]', '> Line 2000 of the long file.', '']).concat(lines.slice(2001)).join('\n');
    const got = await saved();
    same('line 2000 became the box and the other 2999 lines are as they were', got === want, true);
});

// GFM callouts (> [!NOTE]) and quotes, edited by pressing keys.
//
// 0.19.2 merged each run of quote lines into one block: two Backspaces at the start of a
// callout body deleted the body, Enter in a quote dropped the next line's ">", Read Aloud
// ran the lines together ("Line oneline two"), and a "~~~" scene break turned the prose up
// to the next one into code. Each line is its own block again; this pins all four.
group('Editing a callout', { pad: true, width: 1100, height: 800, host: true }, async ({ page, ok: check }) => {
    const load = async (d) => { await page.evaluate((d) => { localStorage.clear(); handleCommand('view_set:mode:preview'); loadMarkdownContent(d); }, d); await settled(page); };
    // Click just before (atStart) or just after a word.
    async function clickAt(word, atStart) {
        const pt = await page.evaluate((w, s) => {
            const tw = document.createTreeWalker(document.getElementById('editor'), NodeFilter.SHOW_TEXT);
            let t; while ((t = tw.nextNode()) && t.nodeValue.indexOf(w) < 0) {}
            const at = t.nodeValue.indexOf(w) + (s ? 0 : w.length);
            const r = document.createRange(); r.setStart(t, at); r.setEnd(t, at);
            const b = r.getBoundingClientRect(); return { x: b.left + (s ? 1 : 0), y: b.top + b.height / 2 };
        }, word, atStart);
        await page.mouse.click(pt.x, pt.y);
        await settled(page);
        if (atStart) await page.keyboard.press('Home');
    }
    const saved = async () => {
        await settled(page);
        await page.evaluate(() => handleCommand('view_set:mode:source'));
        await settled(page);
        return page.evaluate(() => getMarkdownContent(false));
    };

    console.log('=== keys in a callout and a quote ===');
    await load('Intro.\n\n> [!NOTE]\n> Body text.\n\nEnd.');
    await clickAt('Body', true);
    await page.keyboard.press('Backspace'); await page.keyboard.press('Backspace');
    let s = await saved();
    check(s.includes('Body text.'), 'Backspace x2 at the start of a callout body keeps the body', s);

    await load('> Para one.\n>\n> Para two.\n\nAfter.');
    await clickAt('Para one.', false);
    await page.keyboard.press('Enter'); await page.keyboard.type('Y');
    s = await saved();
    check(s.includes('\n> Para two.') && !s.includes('YPara'), 'Enter in a quote keeps the next line as its own quote line', s);

    await load('Intro.\n\n> [!TIP]\n> Body one.\n\nEnd.');
    await clickAt('Tip', false);
    await page.keyboard.type('s');
    s = await saved();
    check(s.includes('> [!TIP] Tips\n> Body one.'), 'typing in the header title saves it as the callout title', s);

    console.log('\n=== what is shown and read ===');
    await load('Intro.\n\n> [!WARNING]\n> Do not do this.\n> Second.\n\nEnd.');
    const shown = await page.evaluate(() => [...document.querySelectorAll('#editor .block')].map(b => b.className));
    check(shown.filter(c => /tz-callout-body/.test(c) && /tz-alert-warning/.test(c)).length === 2, 'both body lines are styled as the warning body', shown);

    const spoken = await page.evaluate(async () => {
        const posts = [];
        window.chrome.webview.postMessage = (m) => posts.push(String(m));
        setSourceDocExt('md');
        if (state.mode !== 'preview') handleCommand('view_set:mode:preview');
        finishLoadContent('Intro.\n\n> [!WARNING]\n> Do not do this.\n> Line two\n\nEnd.', false, false);
        await new Promise(r => setTimeout(r, 300));
        try { window.getSelection().removeAllRanges(); } catch (e) {}
        speakSelection();
        await new Promise(r => setTimeout(r, 300));
        const first = posts.filter(p => p.startsWith('host_tts_play:')).map(p => JSON.parse(p.substring(14)).text);
        const rest = (_ttsChunks || []).map(c => c.text);
        try { handleCommand('tts_stop'); } catch (e) {}
        return first.concat(rest);
    });
    check(spoken.includes('Warning') && spoken.includes('Do not do this.') && spoken.includes('Line two'),
        'Read Aloud says the title, then each line on its own', spoken);

    await load('Chapter.\n\n~~~\n\nScene two.\n\n# Heading Two\n\n~~~\n\nScene three.');
    const h = await page.evaluate(() => !!document.querySelector('#editor h1') && !document.querySelector('#editor pre'));
    check(h, 'a "~~~" scene break is text, and the heading after it stays a heading');
});

// Highlight selection makes one mark: the highlight, and nothing else.
//
// The Marks button acts on mousedown (before focus collapses the selection) and again on
// click. The click found the selection already gone and fell through to "Mark this
// paragraph", bookmarking whichever paragraph was at the top of the view as well
// (Ed, 2026-10-06: highlighting "Highlights" also marked "Requirements..." above it).
group('The selection after a mark', { pad: true, width: 1400 }, async ({ page, ok: assert }) => {
    await page.evaluate(() => loadMarkdownContent(
        'Requirements: an earlier paragraph at the top of the view.\n\n---\n\n## Highlights\n\nWriting follows here.'));
    await page.evaluate(() => handleCommand('view_set:mode:wysiwyg'));
    await settled(page);
    await page.click('.sidebar-tab[data-tab="marks"]');
    await settled(page);

    console.log('=== select a word, press Highlight selection ===');
    // Select the heading's text: click into it, then Home, Shift+End.
    const h = await page.$$eval('#editor .block', bs => bs.findIndex(b => /Highlights/.test(b.textContent)));
    const blocks = await page.$$('#editor .block');
    const box = await blocks[h].boundingBox();
    await page.mouse.click(box.x + 40, box.y + box.height / 2);
    await settled(page);
    await page.keyboard.press('Home');
    await page.keyboard.down('Shift'); await page.keyboard.press('End'); await page.keyboard.up('Shift');
    await settled(page);
    const selected = await page.evaluate(() => String(window.getSelection()));
    assert(/Highlights/.test(selected), 'the word is selected (' + JSON.stringify(selected) + ')');
    const label = await page.$eval('#markAddBtn', b => b.lastElementChild.textContent);
    assert(label === 'Highlight selection', 'the button offers to highlight it (' + label + ')');
    await page.click('#markAddBtn');
    await settled(page);
    const marks = await page.evaluate(() => _marks.map(m => ({ block: m.block, ranged: m.s != null })));
    assert(marks.length === 1, 'exactly one mark (got ' + JSON.stringify(marks) + ')');
    assert(marks.length >= 1 && marks[0].ranged && marks[0].block === h, 'and it is the highlight on that word');

    console.log('\n=== with nothing selected the button still marks the paragraph ===');
    await page.evaluate(() => { window.getSelection().removeAllRanges(); });
    // Found afresh each try: a long document redraws its lines as it scrolls, and one held was gone.
    for (let tries = 0; ; tries++) {
        const p = await page.$$('#editor .block');
        try { await p[p.length - 1].click(); break; } catch (e) { if (tries === 9) throw e; await settled(page); }
    }
    await settled(page);
    const before = await page.evaluate(() => _marks.length);
    await page.click('#markAddBtn');
    await settled(page);
    const after = await page.evaluate(() => _marks.length);
    assert(after === before + 1, 'Mark this paragraph adds one mark (' + before + ' -> ' + after + ')');
});

// "Mark this paragraph" marks the paragraph the cursor is in, pressed for real, in a long file
// and every layout (Ed, 2026-12-26: it marked the first line on screen, wherever the cursor was).
// With the cursor scrolled away, the first line on screen. And the ribbon is beside the words.
// A mark is named by its words, without the Markdown round them.
group('The cursor at a mark', { width: 1400 }, async ({ page, ok }) => {
    const app = process.env.TZ_APP_DIR || path.join(here, '..');
    const LAYOUTS = {
        'two pages': ['view_set:mode:preview', layoutCmd('pages')],
        '1 column': ['view_set:mode:preview', layoutCmd('scroll')],
        'Reader': ['view_set:mode:reader', layoutCmd('page')],
        'Source': ['view_set:mode:source']
    };

    // A long file of numbered paragraphs, a heading every tenth.
    const md = Array.from({ length: 1500 }, (_, i) => (i % 10 ? 'Paragraph ' + i + ' has a few words of its own.' : '## Heading ' + i)).join('\n\n');
    for (const [name, cmds] of Object.entries(LAYOUTS)) {
        console.log('=== ' + name + ' ===');
        await page.reload({ waitUntil: 'load' });      // no marks from the one before
        await page.waitForFunction(() => typeof handleCommand === 'function');
        await page.evaluate(t => loadMarkdownContent(t), md);
        for (const c of cmds) await page.evaluate(c => handleCommand(c), c);
        await settled(page);
        await page.evaluate(() => { switchTab('marks'); goToModelBlock(1200); });
        await settled(page);
        const source = name === 'Source';
        if (source) await page.evaluate(() => sourceEditor.scrollToOffset(sourceEditor.value.indexOf('Paragraph 601 '), 40, 'start'));
        await settled(page);

        // Lines on screen, by their text; one well below the top.
        const lines = () => page.evaluate((source) => [...document.querySelectorAll(source ? '#source-cm .cm-line' : '#editor .block')].map(e => {
            const t = document.createRange(); t.selectNodeContents(e);
            const r = t.getClientRects()[0];
            return r && { t: e.textContent.trim(), x: r.left, y: r.top + r.height / 2 };
        }).filter(l => l && /^(Paragraph|(## )?Heading) \d+/.test(l.t) && l.x > 280 && l.x < 1390 && l.y > 4 && l.y < 860), source);
        const say = () => page.$eval('#markAddBtn', b => b.lastElementChild.textContent);
        const marks = () => page.evaluate(() => _marks.map(m => m.name));
        const press = async () => { await page.click('#markAddBtn'); await settled(page); };
        const num = (s) => +(String(s).match(/\d+/) || [])[0];

        const on = await lines(), want = on.filter(l => /^Para/.test(l.t))[Math.floor(on.length / 2)];
        await page.mouse.click(want.x + 60, want.y);
        await settled(page);
        ok(await say() === 'Mark this paragraph', 'with the cursor in "' + want.t.slice(0, 13) + '" the button offers to mark it', await say());
        await press();
        let m = await marks();
        ok(m.length === 1 && num(m[0]) === num(want.t), 'and it is that one that is marked', [want.t, m, on[0].t]);
        ok(await say() === 'Remove this mark', 'the button then offers to remove it', await say());
        ok(await page.$eval('#marks-list .mark-item.active', r => r.textContent).then(t => num(t) === num(want.t), () => false), 'and its row is the one lit');
        if (name !== 'Reader') {
            await page.keyboard.type('Zq');
            await settled(page);
            const text = await page.evaluate(() => getMarkdownContent());
            const line = text.split('\n').find(l => l.includes('Zq')) || '';
            ok(num(line.replace('Zq', '')) === num(want.t), 'typing goes on in that paragraph', line);
        }

        // The cursor left behind: the first line on screen.
        await page.mouse.move(900, 500);
        await page.evaluate((source) => source ? sourceEditor.scrollToOffset(sourceEditor.value.indexOf('Paragraph 1201 '), 40, 'start') : goToModelBlock(2402), source);
        await settled(page);
        await page.evaluate(() => refreshMarkState());
        await new Promise(r => setTimeout(r, 300));
        const now = await lines();
        await press();
        m = await marks();
        const second = m.map(num).find(n => n !== num(want.t));
        ok(m.length === 2 && Math.abs(second - num(now[0].t)) <= 1, 'scrolled away from the cursor, the first line on screen is marked', [now[0].t, m]);

        if (!source) {
            // A press on a row goes there, and the button is then about that mark.
            await page.click('#marks-list .mark-item[data-mark="0"] .mark-name');
            await settled(page);
            await new Promise(r => setTimeout(r, 500));
            ok(await say() === 'Remove this mark', 'pressing a mark in the list, the button is about that mark', await say());
            // The ribbon, on a paragraph and on a heading.
            await page.evaluate(() => { _marks = []; const b = DocumentModel.blocks; const i = b.findIndex(x => x.raw === '## Heading 610'); goToModelBlock(i); toggleMarkAtBlock(i); toggleMarkAtBlock(i + 2); });
            await settled(page);
            const off = await page.evaluate(() => { paintMarkRibbons(); return [...document.querySelectorAll('#editor .block.tz-marked')].map(e => {
                const t = document.createRange(); t.selectNodeContents(e);
                const w = t.getClientRects()[0], box = e.getClientRects()[0], s = getComputedStyle(e, '::before');
                return Math.round(box.top + parseFloat(s.top) + parseFloat(s.height) / 2 - (w.top + w.height / 2));
            }); });
            ok(off.length === 2 && off.every(o => Math.abs(o) <= 2), 'the ribbon is beside the words, of a heading too', off);
        }
    }

    console.log('=== names ===');
    await page.reload({ waitUntil: 'load' });      // no marks from the one before
    await page.waitForFunction(() => typeof handleCommand === 'function');
    const lines = ['- **Read aloud anywhere:** select a [word](https://example.com)', '## The `end` #', '| One | **Two** |', '|---|---|', '', 'Plain, 2 * 3 * 4', '', '```', 'a **b** c', '```'];
    const want = { '- **Read': 'Read aloud anywhere: select a word', '## The': 'The end', '| One': 'One · Two', 'Plain': 'Plain, 2 * 3 * 4' };
    await page.evaluate(t => loadMarkdownContent(t), lines.join('\n'));
    await settled(page);
    const got = await page.evaluate((starts) => starts.map(s => {
        const i = DocumentModel.blocks.findIndex(b => b.raw.startsWith(s));
        toggleMarkAtBlock(i);
        return _marks.find(m => m.block === i).name;
    }), Object.keys(want));
    ok(JSON.stringify(got) === JSON.stringify(Object.values(want)), 'a mark says what the page shows', got);
    // One stored before with its stars in, and one with a name of the reader's own.
    const back = await page.evaluate(async () => {
        const old = serializeMarks(_marks.slice(0, 2).map((m, i) => Object.assign({}, m, i ? { name: 'My **own**', named: true } : { name: 'Read aloud anywhere:** select a' })));
        loadMarksPayload(old);
        await new Promise(r => setTimeout(r, 900));
        return [...document.querySelectorAll('#marks-list .mark-name')].map(n => n.textContent);
    });
    ok(back[0] === 'Read aloud anywhere: select a word' && back[1] === 'My **own**', 'an older one is put right when it is opened, a name of your own is kept', back);
});

// Bold, italic, strike and code change the selection and nothing else in the line.
//
// The marks model behind them holds text and those marks only, so writing a line back from it
// deleted link addresses, images and code marks from the whole line (found 2026-10-30, strike off
// and Ctrl+B in Source). Strike off in a table wrote ~~ into its separator row. In the gate.
group('Only the marks change', { pad: true, width: 1100, host: true }, async ({ page, same }) => {
    const RICH = 'Top.\n\nalpha WORD **b** [t](https://e.com/a_b "T") ![p](a.png) `c  d` __u__ omega\n\nEnd.';
    const LINES = [RICH,
        'Top.\n\n   * alpha WORD omega\n\nEnd.',
        'Top.\n\n- [x] alpha WORD omega\n\nEnd.',
        'Top.\n\n## alpha WORD omega ##\n\nEnd.',
        'Top.\n\n> alpha WORD omega\n\nEnd.',
        'Top.\n\n| h | i |\n|:--|--:|\n| alpha WORD omega | y |\n\nEnd.',
    ];
    await sleep(450);       // the startup caret timer
    const load = async (d) => { await page.evaluate((d) => { localStorage.clear(); handleCommand('view_set:mode:preview'); loadMarkdownContent(d); }, d); await sleep(100); };
    const md = () => page.evaluate(() => getMarkdownContent(false));
    const selectWord = async () => {
        const pt = await page.evaluate(() => {
            const tw = document.createTreeWalker(document.getElementById('editor'), NodeFilter.SHOW_TEXT);
            let t; while ((t = tw.nextNode()) && t.nodeValue.indexOf('WORD') < 0) {}
            const r = document.createRange(); r.setStart(t, t.nodeValue.indexOf('WORD')); r.setEnd(t, t.nodeValue.indexOf('WORD'));
            const b = r.getBoundingClientRect(); return { x: b.left + 1, y: b.top + b.height / 2 };
        });
        await page.mouse.click(pt.x, pt.y);
        await sleep(40);
        await page.evaluate(() => {
            const tw = document.createTreeWalker(document.getElementById('editor'), NodeFilter.SHOW_TEXT);
            let t; while ((t = tw.nextNode()) && t.nodeValue.indexOf('WORD') < 0) {}
            const at = t.nodeValue.indexOf('WORD');
            const r = document.createRange(); r.setStart(t, at); r.setEnd(t, at + 4);
            const s = getSelection(); s.removeAllRanges(); s.addRange(r);
        });
        await sleep(30);
    };
    const fmt = async (c) => { await page.evaluate((c) => window.__host('fmt:' + c), c); await sleep(70); };
    const MARK = { bold: '**', italic: '*', strike: '~~' };
    for (const doc of LINES) for (const cmd of ['bold', 'italic', 'strike']) {
        await load(doc);
        await selectWord();
        await fmt(cmd);
        same(cmd + ' on keeps the rest', await md(), doc.replace('WORD', MARK[cmd] + 'WORD' + MARK[cmd]));
        await selectWord();
        await fmt(cmd);
        same(cmd + ' off gives the line back', await md(), doc);
    }
    // Source mode: positions in the raw line, marks before the selection.
    for (const doc of [RICH, 'Top.\n\n**b** *i* WORD omega\n\nEnd.', 'Top.\n\n- [x] **b** WORD omega\n\nEnd.']) {
        await load(doc);
        await page.evaluate(() => handleCommand('view_set:mode:source'));
        await sleep(300);
        await page.evaluate(() => { const se = sourceEditor; const a = se.value.indexOf('WORD'); se.focus(); se.setSelectionRange(a, a + 4); });
        await sleep(40);
        await page.keyboard.down('Control'); await page.keyboard.press('b'); await page.keyboard.up('Control');
        await sleep(100);
        same('Ctrl+B in Source', await page.evaluate(() => sourceEditor.value), doc.replace('WORD', '**WORD**'));
    }
});

await finish();
