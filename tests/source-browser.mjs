/**
 * Source: colours, highlights, landing, and what a code block is.
 */
import fs from 'fs';
import path from 'path';
import { group, finish, here, sleep } from './page-suite.mjs';
import { settled } from './settle.mjs';

// Source highlights Markdown and code in Preview's colours, and plain text not at all.
//
// docs/archive/codemirror-source-plan.md, Phase 3 and decisions 2-3. Markdown is parsed by
// CodeMirror and drawn with tzmd-* classes whose CSS is Preview's own rules; code -- a
// file of a code type, or a fenced block -- is drawn with tzcode-* classes from
// 08-code.js's lexers, the same colours Preview's code blocks use. The document's type
// arrives from the host as doc_ext: (setSourceDocExt) before each load.
//
// Checks the classes land on the right text and resolve to the theme's variables -- the
// colours themselves are the theme's, so "right" means "the variable Preview uses".
group('Colours', { width: 1280 }, async ({ page, info, ok: assert }) => {
    const MD = [
        '# Title here',
        '',
        'Some **bold words** and *italic words*, ~~struck~~, `inline code` and a [link text](https://example.com).',
        '',
        '> a quoted line',
        '',
        '- a list item',
        '',
        '```json',
        '{ "key": "value", "n": 42 }',
        '```',
        '',
        'after'
    ].join('\n');
    assert(await page.evaluate(() => !!document.querySelector('#source-cm .cm-editor')), 'Source is CodeMirror, mounted in #source-cm');

    // Load as the host does: doc_ext first, then the text.
    const load = async (ext, text, plain) => {
        await page.evaluate((e, t, p) => {
            setSourceDocExt(e);
            finishLoadContent(t, false, p);
            if (!p) handleCommand('view_set:mode:source');
        }, ext, text, plain);
        await page.waitForFunction(() => state.mode === 'source', { timeout: 5000 });
    };
    const classText = (cls) => page.evaluate((c) => Array.from(document.querySelectorAll('#source-cm .' + c)).map(e => e.textContent), cls);

    console.log('=== Markdown ===');
    await load('md', MD, false);
    await page.waitForFunction(() => !!document.querySelector('#source-cm .tzmd-h1') && !!document.querySelector('#source-cm .tzcode-string'),
        { timeout: 5000 }).catch(() => { });
    const has = async (cls, text, what) => {
        const got = await classText(cls);
        assert(got.some(s => s.includes(text)), what + ' (' + cls + ' on "' + text + '")');
    };
    await has('tzmd-h1', 'Title here', 'the heading');
    await has('tzmd-mark', '#', 'the heading marker is muted');
    await has('tzmd-strong', 'bold words', 'bold');
    await has('tzmd-mark', '**', 'the bold markers are muted');
    await has('tzmd-em', 'italic words', 'italic');
    await has('tzmd-del', 'struck', 'strikethrough');
    await has('tzmd-code', 'inline code', 'inline code');
    await has('tzmd-link', 'link text', 'link text');
    await has('tzmd-url', 'https://example.com', 'the link address');
    await has('tzmd-quote', 'a quoted line', 'the quote');
    await has('tzmd-mark', '-', 'the list marker');
    const fence = await page.evaluate(() => Array.from(document.querySelectorAll('#source-cm .cm-line.tzmd-fence')).map(e => e.textContent));
    info('fence lines: ' + JSON.stringify(fence));
    assert(fence.length === 3 && fence[0].startsWith('```json') && fence[2] === '```', 'the fenced block\'s three lines are tinted');
    await has('tzcode-string', '"value"', 'a string inside the fence, by 08-code.js\'s json lexer');
    await has('tzcode-number', '42', 'a number inside the fence');
    assert((await classText('tzcode-string')).every(s => !s.includes('after')), 'nothing outside the fence is lexed');

    console.log('=== the colours are Preview\'s variables ===');
    const c = await page.evaluate(() => {
        const probe = (varName) => { const d = document.createElement('span'); d.style.color = 'var(' + varName + ')'; document.body.appendChild(d); const v = getComputedStyle(d).color; d.remove(); return v; };
        // The text's span, not a marker's: `#` and `[` carry the heading and link classes
        // too, and are muted on purpose.
        const cs = (sel) => getComputedStyle(document.querySelector('#source-cm ' + sel
            + (sel === '.tzmd-mark' ? '' : ':not(.tzmd-mark):not(.tzmd-url)')));
        const base = parseFloat(getComputedStyle(document.querySelector('#source-cm .cm-content')).fontSize);
        return {
            accent: probe('--accent'), muted: probe('--tx-muted'), tx: probe('--tx'),
            link: cs('.tzmd-link').color, mark: cs('.tzmd-mark').color, h1: cs('.tzmd-h1').color,
            h1Size: parseFloat(cs('.tzmd-h1').fontSize) / base, h1Weight: cs('.tzmd-h1').fontWeight,
            strongWeight: cs('.tzmd-strong').fontWeight, emStyle: cs('.tzmd-em').fontStyle,
            codeFont: cs('.tzmd-code').fontFamily
        };
    });
    info(JSON.stringify(c));
    assert(c.link === c.accent, 'link text is the accent, as Preview\'s links are');
    assert(c.mark === c.muted, 'markers are --tx-muted');
    assert(c.h1 === c.tx && Math.abs(c.h1Size - 2.2) < 0.05 && Number(c.h1Weight) >= 700, 'a level-1 heading is Preview\'s: text colour, 2.2em, bold');
    assert(Number(c.strongWeight) >= 700 && c.emStyle === 'italic', 'bold is bold and italic is italic');
    assert(/Consolas|monospace/i.test(c.codeFont), 'code is in the code face');

    console.log('=== a code file ===');
    await load('css', '/* a note */\nbody { color: "red"; margin: 12px; }\n', true);
    await page.waitForFunction(() => !!document.querySelector('#source-cm .tzcode-comment'), { timeout: 3000 }).catch(() => { });
    await has('tzcode-comment', 'a note', 'a CSS comment');
    await has('tzcode-string', '"red"', 'a CSS string');
    assert((await classText('tzmd-h1')).length === 0 && (await classText('tzmd-mark')).length === 0, 'no Markdown styling on a code file');

    console.log('=== plain text ===');
    await load('txt', '# not a heading\n**not bold** "not a string" 42\n', true);
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => setTimeout(r, 100))));
    const plain = await page.evaluate(() => document.querySelectorAll('#source-cm [class*="tzmd-"], #source-cm [class*="tzcode-"]').length);
    assert(plain === 0, 'a .txt file has no highlighting at all (' + plain + ' styled spans)');

    console.log('=== back to Markdown ===');
    await load('md', MD, false);
    await page.waitForFunction(() => !!document.querySelector('#source-cm .tzmd-h1'), { timeout: 5000 }).catch(() => { });
    assert((await classText('tzmd-h1')).length > 0, 'highlighting returns with the next Markdown document');
});

// Source-mode search highlighting.
//
// Source draws its search marks as CodeMirror decorations on the real text
// (js/modules/01a-source.js; docs/archive/codemirror-source-plan.md). The reader's promises: every
// hit marked, the marks on the matched characters, the ring on the current hit and
// following the keyboard, no stale marks after an edit, a late jump actually shown, and
// nothing left behind on leaving Source. Decorations cannot drift, so the checks read them
// back (sourceEditor.searchMarks()) against findState.matches, and the rendered marks' own
// text against the document.
group('Highlights', {}, async ({ page, info, ok: assert }) => {
    const FILE = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n');

    async function openInSource() {
        await page.evaluate((text) => { setSourceDocExt('md'); loadMarkdownContent(text); handleCommand('view_set:mode:source'); }, FILE);
        await settled(page);
        return { page, eval: (fn, ...args) => page.evaluate(fn, ...args) };
    }

    /** Type a query into the find box and wait, from outside the page, for its hits. */
    async function find(app, q, atLeast) {
        await app.eval((query) => {
            const input = document.getElementById('findInput');
            input.value = query;
            input.dispatchEvent(new Event('input', { bubbles: true }));
        }, q);
        await app.page.waitForFunction((query, n) => findState.query === query && findState.matches.length > n,
            { timeout: 15000, polling: 150 }, q, atLeast);
    }

    // ---------------------------------------------------------------- CodeMirror
    async function codemirrorChecks(app) {
        console.log('\n=== Ctrl+F marks every hit, with focus in the find box ===');
        await app.eval(() => handleCommand('find'));
        await app.page.waitForFunction(() => document.activeElement && document.activeElement.id === 'findInput', { timeout: 3000 }).catch(() => {});
        await find(app, 'scroll', 2000);
        const a = await app.eval(() => {
            const marks = sourceEditor.searchMarks();
            const m = findState.matches;
            const text = sourceEditor.value;
            let placed = marks.length === m.length, wordOk = true;
            for (let i = 0; i < marks.length && placed; i++) {
                if (marks[i].from !== m[i].start || marks[i].to !== m[i].end) placed = false;
                if (text.slice(marks[i].from, marks[i].to) !== text.slice(m[i].start, m[i].end)) wordOk = false;
            }
            const curs = marks.map((x, i) => x.cur ? i : -1).filter(i => i >= 0);
            return { matches: m.length, marks: marks.length, placed, wordOk, curs, index: findState.index,
                active: document.activeElement.id };
        });
        info('matches ' + a.matches + ', marks ' + a.marks + ', current ' + JSON.stringify(a.curs) + ' / index ' + a.index);
        assert(a.matches > 2000, 'Ctrl+F found the hits (' + a.matches + ')');
        assert(a.active === 'findInput', 'focus is in the find box, not in Source');
        assert(a.marks === a.matches && a.placed, 'one mark per hit, on exactly its range');
        assert(a.curs.length === 1 && a.curs[0] === a.index, 'exactly one hit is current, and it is findState\'s');

        console.log('\n=== the marks on screen hold the matched text ===');
        // Only the visible lines are drawn. Each drawn mark is read back to its position in
        // the document and compared with the text there -- a mark on the wrong characters
        // renders different characters.
        const drawn = await app.eval(() => {
            const els = document.querySelectorAll('#source-cm .tz-src-hit');
            const text = sourceEditor.value;
            let wrong = 0, firstBad = null;
            els.forEach((el) => {
                const at = sourceEditor.view.posAtDOM(el, 0);
                const want = text.slice(at, at + el.textContent.length);
                if (want !== el.textContent || !findState.matches.some(m => m.start === at)) {
                    wrong++; if (!firstBad) firstBad = { at, got: el.textContent, want };
                }
            });
            return { n: els.length, wrong, firstBad };
        });
        info('drawn marks: ' + drawn.n);
        assert(drawn.n > 0, 'marks are drawn on the visible text');
        assert(drawn.wrong === 0, 'every drawn mark holds its hit' + (drawn.firstBad ? ' (first bad: ' + JSON.stringify(drawn.firstBad) + ')' : ''));

        console.log('\n=== an edit does not leave stale marks ===');
        await app.eval(() => {
            sourceEditor.setRangeText('ZZZZ', 0, 0, 'end');
            sourceEditor.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await app.page.waitForFunction(() => {
            const marks = sourceEditor.searchMarks(), m = findState.matches;
            return sourceEditor.value.startsWith('ZZZZ') && marks.length === m.length && marks.length > 0
                && marks[0].from === m[0].start;
        }, { timeout: 5000, polling: 100 }).catch(() => {});
        const e = await app.eval(() => {
            const marks = sourceEditor.searchMarks(), m = findState.matches, text = sourceEditor.value;
            let ok = marks.length === m.length;
            for (let i = 0; i < marks.length && ok; i++) if (marks[i].from !== m[i].start || marks[i].to !== m[i].end) ok = false;
            const q = findState.query.toLowerCase();
            const onWord = marks.every(x => text.slice(x.from, x.to).toLowerCase() === q);
            return { ok, onWord, head: text.slice(0, 4) };
        });
        assert(e.head === 'ZZZZ', 'the edit landed');
        assert(e.ok && e.onWord, 'after the edit every mark is on a current hit');

        console.log('\n=== typing above the hits, find bar shut, keeps the marks on their words ===');
        // A live query with the find bar closed (the Search sidebar's case): the input path
        // used to repaint the pre-edit offsets onto the new text, and every mark slid left one
        // character per keystroke typed above it (Ed, 2026-09-27).
        await app.eval(() => { closeFindBar(); runFind('bullet', true, { navigate: false }); });
        await app.page.waitForFunction(() => findState.query === 'bullet' && findState.matches.length > 0, { timeout: 5000 });
        for (let i = 0; i < 6; i++) {
            await app.eval(() => {
                sourceEditor.setRangeText('d', 0, 0, 'end');
                sourceEditor.dispatchEvent(new Event('input', { bubbles: true }));
            });
        }
        const onWord = () => app.eval(() => {
            const t = sourceEditor.value, marks = sourceEditor.searchMarks();
            return { n: marks.length, bad: marks.filter(x => t.slice(x.from, x.to).toLowerCase() !== 'bullet').length };
        });
        const during = await onWord();
        await app.page.waitForFunction(() => {
            const m = findState.matches, t = sourceEditor.value;
            return m.length > 0 && t.slice(m[0].start, m[0].end).toLowerCase() === 'bullet';
        }, { timeout: 3000 }).catch(() => { });
        const settledMarks = await onWord();
        info('while typing ' + JSON.stringify(during) + ', after ' + JSON.stringify(settledMarks));
        assert(during.n > 0 && during.bad === 0, 'while typing, every mark stays on "bullet"');
        assert(settledMarks.n > 0 && settledMarks.bad === 0, 'after the search re-runs, every mark is on "bullet"');
        await app.eval(() => { runFind('', false, { navigate: false }); openFindBar(); });
        await find(app, 'scroll', 2000);

        console.log('\n=== keyboard navigation moves the ring ===');
        // findStep (Up/Down, the find bar arrows) is a different path from findJumpTo (the
        // mouse). The ring once followed the mouse and ignored the keyboard.
        await sleep(2500);      // typing in Source has the search run once more
        const ringAt = () => app.eval(() => ({ ring: sourceEditor.searchMarks().findIndex(x => x.cur), index: findState.index }));
        await app.eval(() => findJumpTo(20));
        await app.page.waitForFunction(() => findState.index === 20, { timeout: 3000 }).catch(() => {});
        const fromMouse = await ringAt();
        await app.eval(() => findStep(1));
        await app.page.waitForFunction(() => findState.index === 21, { timeout: 3000 }).catch(() => {});
        const afterDown = await ringAt();
        await app.eval(() => findStep(-1));
        await app.page.waitForFunction(() => findState.index === 20, { timeout: 3000 }).catch(() => {});
        const afterUp = await ringAt();
        info('ring/index ' + JSON.stringify({ fromMouse, afterDown, afterUp }));
        assert(fromMouse.ring === fromMouse.index, 'the ring is on the hit the mouse chose');
        assert(afterDown.index === fromMouse.index + 1 && afterDown.ring === afterDown.index, 'Down advanced it and the ring followed');
        assert(afterUp.ring === afterUp.index, 'the ring followed Up');

        console.log('\n=== clearing the query clears the marks ===');
        // Alt+S closing the Search sidebar clears the query through runFind(''), which returns
        // before the per-surface branches -- so the marks once survived it.
        // Empty the boxes too, as a reader clearing the search does: left holding "bullet", the
        // sidebar's own debounced search (2 s) re-ran it after the clear when the machine was
        // busy, and the marks came back (a race in this suite, not the product; 2026-11-22).
        await app.eval(() => {
            for (const id of ['sidebarSearchInput', 'findInput']) { const el = document.getElementById(id); if (el) el.value = ''; }
            runFind('', false, { navigate: false });
        });
        await app.page.waitForFunction(() => sourceEditor.searchMarks().length === 0, { timeout: 3000 }).catch(() => {});
        const cleared = await app.eval(() => ({ marks: sourceEditor.searchMarks().length,
            drawn: document.querySelectorAll('#source-cm .tz-src-hit').length }));
        assert(cleared.marks === 0 && cleared.drawn === 0, 'no marks left behind (' + JSON.stringify(cleared) + ')');

        console.log('\n=== jumping to a late match actually shows it ===');
        // A wrapped paragraph is many visual rows: mapping line index onto scrollHeight landed
        // far from the hit. CodeMirror scrolls to the laid-out position itself.
        await find(app, 'lorem', 20);
        await app.eval(() => findJumpTo(findState.matches.length - 1));
        await app.page.waitForFunction(() => !!document.querySelector('#source-cm .tz-src-hit.cur'), { timeout: 3000 }).catch(() => {});
        const jumped = await app.eval(() => {
            const mark = document.querySelector('#source-cm .tz-src-hit.cur');
            const sr = sourceEditor.view.scrollDOM.getBoundingClientRect();
            if (!mark) return { n: findState.matches.length, hasMark: false };
            const mr = mark.getBoundingClientRect();
            return { n: findState.matches.length, hasMark: true, inView: mr.bottom > sr.top + 2 && mr.top < sr.bottom - 2,
                markTop: Math.round(mr.top), viewTop: Math.round(sr.top), viewBottom: Math.round(sr.bottom) };
        });
        info('late jump: ' + JSON.stringify(jumped));
        assert(jumped.n > 20, 'the wrapping-paragraph query has enough hits (' + jumped.n + ')');
        assert(jumped.hasMark && jumped.inView, 'the current hit is drawn inside the visible part of Source');

        console.log('\n=== leaving Source takes the marks with it ===');
        await app.eval(() => handleCommand('view_set:mode:preview'));
        await app.page.waitForFunction(() => state.mode === 'wysiwyg', { timeout: 5000 });
        const left = await app.eval(() => ({ shown: isSourceShown(), marks: sourceEditor.searchMarks().length }));
        assert(!left.shown && left.marks === 0, 'Source is hidden and holds no marks (' + JSON.stringify(left) + ')');
    }

    // ---------------------------------------------------------------- run
    const app = await openInSource();
    assert(await app.eval(() => !!document.querySelector('#source-cm .cm-editor')), 'Source is CodeMirror, mounted in #source-cm');
    await codemirrorChecks(app);
});

// Source lands where it should: switching modes keeps the line, and typewriter mode keeps
// the caret.
//
// docs/archive/codemirror-source-plan.md, Phase 2. Source reads and sets its scroll position by
// real line layout (sourceEditor.topLine(), scrollToOffset). The textarea it replaced could
// only estimate from the scroll fraction, which a wrapped paragraph throws off.
//
// Typewriter mode scrolls on every caret move; until 2026-09-27 it also put the caret at
// the start of its line every time.
group('Landing on a line', { width: 1280 }, async ({ page, info, ok: assert }) => {
    const MD = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n');

  for (const engine of ['codemirror']) {
    console.log('\n##### Source on ' + engine + ' #####');
    const exact = engine === 'codemirror';
    assert(await page.evaluate(() => !!document.querySelector('#source-cm .cm-editor')), 'Source is CodeMirror, mounted in #source-cm');
    // A frame first, as in the app: CodeMirror learns it is hidden at its first measure, and
    // a load before that is fitted by CodeMirror itself (the check below was blind without it).
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => setTimeout(r, 50))));
    await page.evaluate((md) => { finishLoadContent(md, false, false); }, MD);
    // Loaded in Preview, Source hidden: CodeMirror must hold a screenful, not the file. It drew
    // all 4,582 lines while hidden, and the first switch to Source froze 888 ms laying them out
    // (refitHidden, 01a-source.js, 2026-12-06).
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => setTimeout(r, 50))));
    const hiddenLines = await page.evaluate(() => document.querySelectorAll('#source-cm .cm-line').length);
    assert(hiddenLines > 0 && hiddenLines < 400, 'hidden Source draws a screenful, not the file (' + hiddenLines + ' lines drawn)');
    await page.evaluate(() => handleCommand('view_set:mode:source'));
    await page.waitForFunction(() => state.mode === 'source', { timeout: 5000 });
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => setTimeout(r, 50))));

    console.log('=== the line put at the top is the line read back ===');
    for (const want of [900, 2000, 3500]) {
        await page.evaluate((n) => scrollSourceToHardLine(n, false), want);
        // Read it once it has stopped moving: CodeMirror refines its line heights over a
        // few frames, and a fixed 50 ms wait read "2003 for 2000" when the gate ran suites
        // in parallel and frames came slower. Two frames agreeing, within 2 s.
        const got = await page.evaluate(() => new Promise((resolve) => {
            const t0 = performance.now();
            let last = null;
            const tick = () => {
                const now = hardLineFromSourceScrollTop();
                if (now === last || performance.now() - t0 > 2000) return resolve(now);
                last = now;
                requestAnimationFrame(() => setTimeout(tick, 30));
            };
            requestAnimationFrame(() => setTimeout(tick, 30));
        }));
        info('line ' + want + ' -> read back ' + got);
        if (exact) assert(Math.abs(got - want) <= 1, 'line ' + want + ' reads back as ' + got);
    }

    console.log('=== typewriter mode scrolls without moving the caret ===');
    const tw = await page.evaluate(() => {
        state.typewriterMode = true;
        const v = sourceEditor.value;
        // Mid-line on a line long enough to have a middle, so "moved to the line start"
        // is a difference the check can see.
        let line = 2500, ls = 0, le = 0;
        for (; line < 2600; line++) {
            ls = sourceOffsetAtHardLine(v, line);
            le = v.indexOf('\n', ls); if (le < 0) le = v.length;
            if (le - ls > 10) break;
        }
        const at = ls + 5;
        sourceEditor.focus();
        sourceEditor.setSelectionRange(at, at);
        const before = sourceEditor.selectionStart;
        applyTypewriterScroll(true);
        return { line, lineStart: ls, before, after: sourceEditor.selectionStart };
    });
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => setTimeout(r, 50))));
    assert(tw.before === tw.lineStart + 5, 'premise: the caret is mid-line on line ' + tw.line);
    assert(tw.after === tw.before, 'the caret stays where it was (' + tw.before + ' -> ' + tw.after + ')');
    if (exact) {
        const c = await page.evaluate(() => {
            const v = sourceEditor.view, r = v.coordsAtPos(sourceEditor.selectionStart), s = v.scrollDOM.getBoundingClientRect();
            return r ? { frac: ((r.top + r.bottom) / 2 - s.top) / s.height } : null;
        });
        info('caret at ' + (c ? Math.round(c.frac * 100) : '?') + '% of the view height');
        assert(c && c.frac > 0.35 && c.frac < 0.65, 'the caret\'s line is centred');
    }
    await page.evaluate(() => { state.typewriterMode = false; });

    console.log('=== Source -> Preview keeps the line on screen ===');
    await page.evaluate(() => { scrollSourceToHardLine(1500, false); });
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => setTimeout(r, 50))));
    const srcTop = await page.evaluate(() => hardLineFromSourceScrollTop());
    await page.evaluate(() => { document.activeElement && document.activeElement.blur && document.activeElement.blur(); handleCommand('view_set:mode:preview'); });
    await page.waitForFunction(() => state.mode === 'wysiwyg', { timeout: 5000 });
    await page.evaluate(() => new Promise(r => setTimeout(r, 600)));
    // "Keeps the line" means the line is on screen. Preview's own reading
    // (hardLineFromPreviewViewport) is the START line of the block at the view's CENTRE, so a
    // number comparison against Source's top line is off by a block's length on a correct
    // landing -- ask whether the line's block is inside the visible pane instead.
    const pv = await page.evaluate((line) => {
        const bi = modelLocationFromDocumentLine(line).blockIndex;
        const el = document.querySelector('#editor .block[data-model-index="' + bi + '"]');
        const c = document.getElementById('main-container').getBoundingClientRect();
        if (!el) return { bi, mounted: false, centre: hardLineFromPreviewViewport() };
        const r = el.getBoundingClientRect();
        return { bi, mounted: true, visible: r.bottom > c.top + 4 && r.top < c.bottom - 4, top: Math.round(r.top - c.top),
            centre: hardLineFromPreviewViewport() };
    }, srcTop);
    info('Source top ' + srcTop + ' -> Preview: block ' + pv.bi + (pv.mounted ? ' at ' + pv.top + 'px' : ' not mounted') + ', centre line ' + pv.centre);
    if (exact) assert(pv.mounted && pv.visible, 'Preview shows line ' + srcTop);

    console.log('=== Preview -> Source keeps the line on screen ===');
    await page.evaluate(() => restoreStickyDocumentLine(3000, true));
    await page.evaluate(() => new Promise(r => setTimeout(r, 400)));
    const pv2 = await page.evaluate(() => hardLineFromPreviewViewport());
    await page.evaluate(() => handleCommand('view_set:mode:source'));
    await page.waitForFunction(() => state.mode === 'source', { timeout: 5000 });
    await page.evaluate(() => new Promise(r => setTimeout(r, 400)));
    const src2 = await page.evaluate(() => hardLineFromSourceScrollTop());
    info('Preview (centre block starts at line ' + pv2 + ') -> Source top ' + src2);
    if (exact) {
        // Line 3000 was restored in Preview; Source must show it.
        const shown = await page.evaluate((line) => {
            const v = sourceEditor.view, s = v.scrollDOM.getBoundingClientRect();
            const r = v.coordsAtPos(v.state.doc.line(line).from);
            return !!r && r.bottom > s.top && r.top < s.bottom;
        }, 3000);
        assert(shown, 'Source shows line 3000 (top line ' + src2 + ')');
    }
  }
});

// Every feature that reads the document sees what was just typed in Source (2026-11-22).
//
// In Source the text is the Source editor's; the Preview blocks still in the page are the
// text as it was when Preview was left. Export to HTML read the document after copying those
// stale blocks back into it, and left out what was typed in Source; Print read the Source
// editor's drawn lines, a window of them. This types a new heading and a new quotation in
// Source, then -- without switching back -- asks each reader for the document and looks for
// them. A new feature that reads the document belongs in this list.
group('Files that are only Source', { width: 1300, host: true }, async ({ page, ok }) => {
    await page.evaluate(() => { setSourceDocExt('md'); handleCommand('view_set:mode:preview'); loadMarkdownContent('# Story\n\n"Hello," said Anna.\n\nThe end of the first part.'); });
    await new Promise(r => setTimeout(r, 300));
    await page.evaluate(() => handleCommand('view_set:mode:source'));
    await new Promise(r => setTimeout(r, 500));
    // Typed with real keys: a word on an existing line (no Enter), then new lines.
    await page.evaluate(() => { const se = sourceEditor; const at = se.value.indexOf('first part') + 'first part'.length; se.focus(); se.setSelectionRange(at, at); });
    await page.keyboard.type(' QzSameLine');
    await page.evaluate(() => { const se = sourceEditor; se.focus(); se.setSelectionRange(se.value.length, se.value.length); });
    await page.keyboard.type('\n\n## QzHeading\n\n"Quiet," said Qzoltan.');
    await new Promise(r => setTimeout(r, 200));
    const r = await page.evaluate(async () => {
        const wait = (ms) => new Promise(res => setTimeout(res, ms));
        const out = {};
        out.save = getMarkdownContent(false);
        out.exportHtml = new DOMParser().parseFromString(generateExportHtml(), 'text/html').body.textContent;
        try { const t = castScanTexts(); out.findCharacters = JSON.stringify(t.texts || t); } catch (e) { out.findCharacters = 'threw ' + e.message; }
        updateOutline(); await wait(100);
        out.outline = (document.getElementById('tab-outline') || {}).textContent || '';
        window.__sent.length = 0; (typeof updateStatsNow === 'function' ? updateStatsNow : updateStats)(); await wait(100);
        out.words = ((window.__sent.filter(m => m.startsWith('stats:')).pop() || '').slice(6).split(',')[0]) | 0;
        const se = sourceEditor; se.focus(); se.setSelectionRange(0, 0);
        window.__sent.length = 0; speakSelection(); await wait(300);
        out.readAloud = (window.__sent.find(m => m.startsWith('host_tts_play:')) || '') + _ttsChunks.map(c => c.text).join('\n');
        stopReading();
        const prep = tzPreparePrint();
        out.print = (document.getElementById('tzPrintSource') || {}).textContent || ('no copy: ' + prep);
        window.dispatchEvent(new Event('afterprint'));
        DocumentModel.syncMountedToModel();
        out.modelAfterSync = DocumentModel.toMarkdown();
        return out;
    });
    const has = (s, w) => String(s || '').indexOf(w) >= 0;
    for (const [name, what] of [['Save', r.save], ['Export to HTML', r.exportHtml], ['Print / Export PDF', r.print], ['Read Aloud from the top', r.readAloud], ['the document model after a sync from the page', r.modelAfterSync]]) {
        ok(has(what, 'QzSameLine') && has(what, 'QzHeading') && has(what, 'Qzoltan'), name + ' has what was typed in Source', JSON.stringify(String(what).slice(-120)));
    }
    ok(has(r.findCharacters, 'Qzoltan'), 'Find characters reads the new quotation');
    ok(has(r.outline, 'QzHeading'), 'the outline shows the new heading');
    ok(r.words === 15, 'the word count counts the typed words (' + r.words + ')');
});

// Source hands the host exactly the text a <textarea> would.
//
// docs/archive/codemirror-source-plan.md, section 5.1: Source is moving from a textarea to
// CodeMirror, and the host's save path reads Source's text directly
// (FetchDocumentStateBlocking in TypoZen_App.cs, reproduced below as HOST_READ). A
// difference of one byte there is a changed file on disk.
//
// The reference is a plain textarea created in the same page: whatever Source is built
// on, it must give back what that textarea gives back for the same input -- the text,
// the "unsaved" flag the host reads with it, and the text after an edit is made and
// undone by hand. Nothing here asserts what the right normalisation IS; only that Source
// does not differ from a textarea -- the control Source replaced, and the behaviour the
// host's save path was written against.
group('There and back', { width: 1280 }, async ({ page, info, ok: assert }) => {
    const CORPUS = [
        ['empty', ''],
        ['one line, no final newline', 'hello'],
        ['only newlines', '\n\n\n'],
        ['CRLF', 'first\r\nsecond\r\n'],
        ['lone CR', 'first\rsecond'],
        ['mixed endings', 'a\r\nb\nc\rd\n'],
        ['BOM', '﻿# Title\n\nBody\n'],
        ['tabs and trailing spaces', '\tindented  \n  \t\nhard break  \nend'],
        ['NUL', 'a\u0000b\n'],
        ['lone surrogates', 'x\uD800y\uDC00z\n'],
        ['emoji ZWJ sequence', '👩‍👩‍👧 family\n'],
        ['line and paragraph separators', 'a b c\n'],
        ['100,000-character line', 'w'.repeat(100000) + '\n'],
        ['Markdown with markers', '# H\n\n- a\n  - b\n\n> q\n\n```js\nconst x = 1;\n```\n\n**b** *i* [l](u)\n']
    ];

    // FetchDocumentStateBlocking's script, as the host sends it.
    const HOST_READ = "(function(){ try {" +
        "  if (state && state.mode === 'source' && sourceEditor) {" +
        "    var c = sourceEditor.value || '';" +
        "    return (c !== state.lastSavedContent ? '1' : '0') + c;" +
        "  }" +
        "  return getDocumentStateTagged();" +
        "} catch(e) { try { return getMarkdownContent(false); } catch(e2) { return null; } } })()";

    const show = (s) => JSON.stringify(s == null ? s : (s.length > 60 ? s.slice(0, 60) + '...(' + s.length + ')' : s));
  for (const engine of ['codemirror']) {
    console.log('\n##### Source on ' + engine + ' #####');
    await page.waitForFunction(() => typeof handleCommand === 'function' && typeof finishLoadContent === 'function', { timeout: 15000 });
    assert(await page.evaluate(() => !!document.querySelector('#source-cm .cm-editor')), 'Source is CodeMirror, mounted in #source-cm');

    for (const [name, text] of CORPUS) {
        console.log('=== ' + name + ' ===');
        const r = await page.evaluate((text, hostRead) => {
            const ref = document.createElement('textarea');
            ref.value = text;
            const expected = ref.value;
            // A plain file: the host's forcePlain load, straight into Source.
            finishLoadContent(text, false, true);
            const mode = state.mode;
            const tagged = (0, eval)(hostRead);
            // An edit made and taken back by hand leaves the text as it was.
            const before = sourceEditor.value;
            const end = before.length;
            sourceEditor.setRangeText('X', end, end, 'end');
            const withX = sourceEditor.value;
            sourceEditor.setRangeText('', end, end + 1, 'end');
            const after = sourceEditor.value;
            return {
                mode, expected, value: before,
                flag: tagged == null ? null : tagged.charAt(0),
                hostText: tagged == null ? null : tagged.slice(1),
                refFlag: expected !== text ? '1' : '0',
                editOk: withX === before + 'X', after
            };
        }, text, HOST_READ);
        assert(r.mode === 'source', 'opens in Source');
        assert(r.value === r.expected, 'Source text equals the textarea\'s', show(r.value) + ' vs ' + show(r.expected));
        assert(r.hostText === r.expected, 'the host\'s save read returns that text', show(r.hostText));
        assert(r.flag === r.refFlag, 'the unsaved flag is the textarea\'s (' + r.refFlag + ')', 'got ' + r.flag);
        // The host turns CRLF into LF before a file reaches the page (TypoZen_App.cs, load
        // path) and back on save, so only a lone CR can get this far in the app.
        if (r.refFlag === '1') info('a textarea rewrites this input, so the page alone would flag it unsaved');
        assert(r.editOk && r.after === r.value, 'an edit made and removed leaves the text byte for byte');
    }

    // A Markdown document shown in Source: Source holds what the mode switch serialises
    // (getMarkdownContent -- which keeps a final newline DocumentModel.toMarkdown() drops).
    console.log('=== Markdown document switched to Source ===');
    const md = CORPUS[CORPUS.length - 1][1];
    await page.evaluate((m) => { finishLoadContent(m, false, false); handleCommand('view_set:mode:source'); }, md);
    await page.waitForFunction(() => state.mode === 'source', { timeout: 5000 });
    const m = await page.evaluate((hostRead) => {
        const ref = document.createElement('textarea');
        ref.value = getMarkdownContent();
        const tagged = (0, eval)(hostRead);
        return { expected: ref.value, value: sourceEditor.value, hostText: tagged == null ? null : tagged.slice(1) };
    }, HOST_READ);
    assert(m.value === m.expected, 'Source text equals the document\'s Markdown through a textarea', show(m.value) + ' vs ' + show(m.expected));
    assert(m.hostText === m.expected, 'the host\'s save read returns that text');
  }
});

// Fenced code blocks respect View > Word Wrap (body.nowrap), and always wrap in Pages.
//
// #editor pre > code[class^="lang-"] used to set `white-space: pre !important`, which
// ignored Word Wrap in Scroll mode (clipping lines behind a horizontal scrollbar) and
// overrode `#editor.page-mode pre`'s `white-space: pre-wrap` (bleeding lines out of
// the code box across the 2-column gutter).
group('Code wraps', { width: 520, height: 800, host: true }, async ({ page, ok: check }) => {
    const DOC = [
        '# Heading',
        '',
        '```text',
        'Videos\\Animation Director\\',
        '  <picture-stem>\\',
        '    picture.txt                 Last known path of original source image ("generated" for Text-only)',
        '    source.jpg / source.sha256  Self-contained backup + SHA-256 hash for automatic moved-file recovery',
        '```',
        '',
        'After.',
    ].join('\n');
    await page.evaluate((doc) => {
        localStorage.clear();
        handleCommand('view_set:mode:preview');
        handleCommand('view_set:layout:scroll');
        handleCommand('wordwrap_on');
        loadMarkdownContent(doc);
    }, DOC);
    await settled(page);

    const measure = () => page.evaluate(() => {
        const pre = document.querySelector('#editor pre');
        const code = pre && pre.querySelector('code');
        if (!pre || !code) return null;
        const preCs = getComputedStyle(pre);
        const codeCs = getComputedStyle(code);
        const preRect = pre.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(code);
        const rects = [...range.getClientRects()].filter(r => r.width > 0 && r.height > 0);
        // Measure visible (non-whitespace) ink bounds: under `white-space: pre-wrap`,
        // trailing spaces at a wrap point hang past the line box per CSS Text 3 without
        // overflowing or painting ink.
        let maxInkRight = -Infinity;
        const tw = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
        let t;
        while ((t = tw.nextNode())) {
            const s = t.nodeValue;
            const re = /\S+/g;
            let match;
            while ((match = re.exec(s))) {
                const wr = document.createRange();
                wr.setStart(t, match.index);
                wr.setEnd(t, match.index + match[0].length);
                for (const r of wr.getClientRects()) {
                    if (r.width > 0 && r.height > 0 && r.right > maxInkRight) maxInkRight = r.right;
                }
            }
        }
        return {
            nowrap: document.body.classList.contains('nowrap'),
            pageMode: document.getElementById('editor').classList.contains('page-mode'),
            preWs: preCs.whiteSpace,
            codeWs: codeCs.whiteSpace,
            scrollWidth: pre.scrollWidth,
            clientWidth: pre.clientWidth,
            preRight: Math.round(preRect.right),
            maxInkRight: Math.round(maxInkRight),
            overflowPx: Math.round(maxInkRight - preRect.right),
            lineCount: rects.length,
        };
    });

    console.log('=== 1-Col Scroll: Word Wrap ON (default) ===');
    let m = await measure();
    check(m && m.codeWs === 'pre-wrap', 'code inherits white-space: pre-wrap', m);
    check(m && m.scrollWidth <= m.clientWidth + 1, 'pre does not horizontally overflow when Word Wrap is ON', m);
    check(m && m.overflowPx <= 1 && m.lineCount > 4, 'long fence lines wrap inside the pre box', m);

    console.log('\n=== 1-Col Scroll: Word Wrap OFF ===');
    await page.evaluate(() => handleCommand('wordwrap_off'));
    await settled(page);
    m = await measure();
    check(m && m.nowrap === true && m.codeWs === 'pre', 'code switches to white-space: pre when Word Wrap is OFF', m);
    check(m && m.scrollWidth > m.clientWidth + 20, 'pre scrolls horizontally when Word Wrap is OFF', m);

    console.log('\n=== 1-Col Scroll: Word Wrap toggled back ON ===');
    await page.evaluate(() => handleCommand('wordwrap_on'));
    await settled(page);
    m = await measure();
    check(m && m.nowrap === false && m.codeWs === 'pre-wrap', 'code returns to pre-wrap when Word Wrap is re-enabled', m);
    check(m && m.scrollWidth <= m.clientWidth + 1, 'pre stops overflowing when Word Wrap is re-enabled', m);

    console.log('\n=== 2-Col Pages: Word Wrap ON and forced OFF ===');
    await page.setViewport({ width: 1100, height: 800 });
    await page.evaluate(() => {
        handleCommand('view_set:layout:pages');
    });
    await settled(page);
    m = await measure();
    check(m && m.pageMode === true && m.codeWs === 'pre-wrap', '2-Col Pages keeps pre-wrap on code fence', m);
    check(m && m.overflowPx <= 1, '2-Col Pages line boxes do not bleed past the pre box', m);

    await page.evaluate(() => handleCommand('wordwrap_off'));
    await settled(page);
    m = await measure();
    check(m && m.nowrap === true && m.pageMode === true && m.codeWs === 'pre-wrap', '2-Col Pages still forces pre-wrap even with body.nowrap', m);
    check(m && m.overflowPx <= 1, '2-Col Pages with body.nowrap does not bleed past the pre box', m);

    // Wrapping tokens in elements once let the editor split them into lines: a 9-line file became 17.
    console.log('=== Code is coloured without touching the document ===');
    const F = '```', CODE = 'Prose.\n\n' + F + 'js\n// note\nconst a = "x" + 1;\n' + F + '\n\n' + F + '\nplain\n' + F;
    await page.evaluate((d) => { handleCommand('view_set:layout:scroll'); loadMarkdownContent(d); }, CODE);
    await settled(page);
    const coloured = () => page.evaluate(() => ({ fences: paintCodeFences(),
        kinds: ['keyword', 'string', 'comment', 'number'].filter(c => (CSS.highlights.get('tzcode-' + c) || { size: 0 }).size > 0).length,
        added: document.querySelectorAll('#editor pre code *').length, text: getMarkdownContent(false).replace(/\n+$/, '') }));
    m = await coloured();
    check(m.fences === 1 && m.kinds === 4, 'the fence with a language is coloured, the bare one is not', m);
    check(m.added === 0 && m.text === CODE, 'nothing is added to the page or the text', m);
    await page.evaluate(() => { const b = editor.querySelector('.block'); focusBlock(b, 5); });
    await page.keyboard.type('XY');
    await settled(page);
    m = await coloured();
    check(m.added === 0 && m.text === CODE.replace('Prose', 'ProseXY'), 'typing beside a fence changes only that line', m);
});

// A code fence indented by up to three spaces is a code block in Preview, as in Markdown and
// in Source (2026-11-22).
//
// Preview took a fence only in column 0. A code block in a list item ("- step" then
// "  ```js") showed as one paragraph per code line, and Heading on one of them made it a
// heading where Source, knowing it was code, did nothing. A closing fence indented by one
// to three spaces ("   ```") was missed, so the block ran on into the text after it. The code
// lines are drawn and saved as written, indent and all. A line that only starts with
// backticks and has more after them ("```` ```css ```` and") is inline code, not a fence.
group('A fence with an indent', { height: 800, host: true }, async ({ page, same }) => {
    const B = '```';
    const view = (md) => page.evaluate(async (m) => {
        setSourceDocExt('md'); handleCommand('view_set:mode:wysiwyg'); loadMarkdownContent(m);
        await new Promise(r => setTimeout(r, 120));
        return { blocks: [...document.querySelectorAll('#editor .block')].map(b => (b.firstElementChild || b).tagName + ':' + b.innerText), saved: getMarkdownContent(false) };
    }, md);

    let md = '- Ensure it:\n  ' + B + 'csharp\n  if (a)\n      run();\n  ' + B + '\nAfter';
    let v = await view(md);
    same('a fence in a list item is one code block', v.blocks.join(' | '), 'UL:Ensure it: | PRE:  if (a)\n      run(); | P:After');
    same('and saves exactly', v.saved, md);

    md = 'Para\n' + B + '\ncode();\n   ' + B + '\nAfter';
    v = await view(md);
    same('a closing fence indented by three spaces ends the block', v.blocks.join(' | '), 'P:Para | PRE:code(); | P:After');
    same('and saves exactly', v.saved, md);

    md = 'Intro\n  ```` ```css ```` and more\nEnd';
    v = await view(md);
    same('backticks with more backticks after them are inline code, not a fence', v.blocks.length, 3);
    same('and save exactly', v.saved, md);

    md = 'Top\n\n    ' + B + '\nnot code\n    ' + B;
    v = await view(md);
    same('four spaces is not a fence', v.blocks.some(b => b.startsWith('PRE:')), false);

    // Heading on a line of indented code: Preview and Source both leave it alone.
    md = '- step\n  ' + B + '\n  int slot = 1;\n  ' + B + '\nEnd';
    const out = await page.evaluate(async (m) => {
        const wait = (ms) => new Promise(r => setTimeout(r, ms));
        handleCommand('view_set:mode:source'); loadMarkdownContent(m); await wait(150);
        const off = m.indexOf('int slot');
        sourceEditor.focus(); sourceEditor.setSelectionRange(off, off);
        applyFormatting('h2'); await wait(80);
        const src = sourceEditor.value.replace(/\n+$/, '');
        handleCommand('view_set:mode:wysiwyg'); loadMarkdownContent(m); await wait(150);
        const code = document.querySelector('#editor pre code');
        const t = code.firstChild; const r = document.createRange(); r.setStart(t, 4); r.collapse(true);
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
        applyFormatting('h2'); await wait(80);
        return { src, preview: getMarkdownContent(false).replace(/\n+$/, '') };
    }, md);
    same('Heading on a code line: Preview gives what Source gives', out.preview, out.src);
});

// One code-fence rule, everywhere (2026-11-22).
//
// The rule was written out in some twenty places with five regexes, and they disagreed:
// the block split took backticks only, while the Source line scanners and the edit helpers
// also took "~~~" and any indent; the renderer and the serializer disagreed about which last
// line closes a block; and the paste split was a drifted copy of the block split. Now
// tzFenceOpen / tzFenceClose / tzFenceRaw / tzFenceLineStates / tzFenceAt (01-core.js) are
// the rule, and this holds each place that disagreed to it.
group('What is a fence', { height: 800, host: true }, async ({ page, same, quiet }) => {
    const B = '```';
    // The block split: what is one code block.
    const split = (t) => page.evaluate((x) => splitMarkdownToBlockRaws(x), t);
    same('a "~~~" scene break is prose, not a fence', await split('One\n~~~\nTwo'), ['One', '~~~', 'Two']);
    same('three spaces before a fence is a fence', (await split('   ' + B + '\nx\n   ' + B)).length, 1);
    same('four spaces is not', (await split('    ' + B + '\nx\n    ' + B)).length, 3);
    same('a "```js" line inside a block does not close it (as Source shows)', await split(B + '\na\n' + B + 'js\nb\n' + B + '\nafter'), [B + '\na\n' + B + 'js\nb\n' + B, 'after']);
    same('backticks with more backticks after them are inline code', await split('```` ```css ```` and\nnext'), ['```` ```css ```` and', 'next']);

    // In Source, the text after a "~~~" line is prose: Bold formats it.
    const boldAfter = await page.evaluate(async () => {
        const wait = (ms) => new Promise(r => setTimeout(r, ms));
        setSourceDocExt('md'); handleCommand('view_set:mode:source'); loadMarkdownContent('Scene one.\n~~~\nScene two starts here.'); await wait(200);
        // A bare caret: the single-line path, which scanned the text above for fences.
        const v = sourceEditor.value; const at = v.indexOf('Scene two');
        sourceEditor.focus(); sourceEditor.setSelectionRange(at, at);
        applyFormatting('h2'); await wait(80);
        const h = sourceEditor.value.split('\n')[2];
        loadMarkdownContent('Scene one.\n~~~\nScene two starts here.'); await wait(150);
        const v2 = sourceEditor.value; const at2 = v2.indexOf('starts') + 2;
        sourceEditor.focus(); sourceEditor.setSelectionRange(at2, at2);
        applyFormatting('bold'); await wait(80);
        return { h, bold: sourceEditor.value.split('\n')[2] };
    });
    same('in Source, a caret after a "~~~" scene break: Heading applies', boldAfter.h, '## Scene two starts here.');
    same('and Bold applies', boldAfter.bold !== 'Scene two starts here.', true);

    // A paste of a table straight followed by a code block keeps their order.
    const pasted = await page.evaluate(async (b) => {
        const wait = (ms) => new Promise(r => setTimeout(r, ms));
        handleCommand('view_set:mode:preview'); loadMarkdownContent('Top\n\nEnd'); await wait(150);
        const blk = document.querySelector('#editor .block[data-model-index="1"]');
        const r = document.createRange(); r.selectNodeContents(blk); r.collapse(true);
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
        pasteLikeCtrlV('', '| a | b |\n|---|---|\n| 1 | 2 |\n' + b + '\ncode\n' + b, false); await wait(200);
        return getMarkdownContent(false);
    }, B);
    same('a pasted table then code block stay in that order', pasted.indexOf('| a | b |') >= 0 && pasted.indexOf('| a | b |') < pasted.indexOf(B + '\ncode'), true);

    // A "````" block left open with a "```" last line: that line is code, saved once.
    const doc = '````\ncode\n```';
    const saved = await page.evaluate(async (d) => {
        const wait = (ms) => new Promise(r => setTimeout(r, ms));
        loadMarkdownContent(d); await wait(150);
        const blk = document.querySelector('#editor .block');
        const code = blk.querySelector('pre code'); const t = code.firstChild;
        const r = document.createRange(); r.setStart(t, 0); r.collapse(true);
        const s = getSelection(); s.removeAllRanges(); s.addRange(r); editor.focus();
        return { shown: code.textContent };
    }, doc);
    same('a "```" last line of a "````" block is drawn as code', saved.shown.indexOf('```') >= 0, true);
    await page.keyboard.type('X'); await quiet();
    // A guard: this passed before the rules were merged too, but renderer and serializer
    // used different closing rules here, and now they share one.
    same('and after an edit it is saved once, not twice',await page.evaluate(() => getMarkdownContent(false).replace(/\n+$/, '')), '````\nXcode\n```');
});

await finish();
