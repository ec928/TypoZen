/**
 * Find, Replace and Search: by the keys and the mouse.
 */
import fs from 'fs';
import path from 'path';
import { group, finish, here, sleep } from './page-suite.mjs';
import { settled, untilPage } from './settle.mjs';
import { layoutCmd, setLayout } from './layouts.mjs';

// Find and Replace from the keyboard, in the large document, in every layout (2026-12-25).
//
// After Enter in Find, Preview gave the keyboard to the document: the next Backspace or letter
// deleted or overwrote the hit, and Ctrl+Enter did not replace. Replace went back to the first hit
// in the document and changed the same word again. Replace All went to the top of the document.
const MD = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '');
const VIEWS = {
    pages: layoutCmd('pages'),
    scroll: layoutCmd('scroll'),
    source: 'view_set:mode:source'
};
for (const lay of Object.keys(VIEWS)) group('Keys in the Find box, ' + lay, { width: 1280 }, async ({ page, ok }) => {
    await page.evaluate(() => handleCommand('view_set:mode:preview'));
    await page.evaluate(m => loadMarkdownContent(m), MD); await settled(page);
    await page.evaluate(x => handleCommand(x), VIEWS[lay]); await settled(page);
    const kb = page.keyboard, chord = async (m, k) => { await kb.down(m); await kb.press(k); await kb.up(m); };
    const text = () => page.evaluate(() => getMarkdownContent(false));
    const st = () => page.evaluate(() => ({ at: document.activeElement.id, find: document.getElementById('findInput').value, i: findState.index }));
    const top = () => page.evaluate(() => state.mode === 'source' ? hardLineFromSourceScrollTop() : hardLineFromPreviewViewport());
    const orig = await text();
    ok(orig === MD, 'the document is loaded whole');

    // Half way down, where the reader is.
    if (lay === 'source') await page.evaluate(() => { const p = sourceEditor.value.length >> 1; sourceEditor.focus(); sourceEditor.setSelectionRange(p, p); sourceEditor.scrollToOffset(p, 100); });
    else await page.evaluate(() => goToModelBlock(1500));
    await settled(page);
    const start = await top();
    await chord('Control', 'h');
    ok((await st()).at === 'findInput', 'Ctrl+H with nothing to find starts in Find');
    await kb.type('the', { delay: 20 }); await kb.press('Enter');
    const hit = async () => page.evaluate(() => getFindHaystack().haystack.slice(0, findState.matches[findState.index].start).split('\n').length);
    ok(start > 1000 && await hit() >= start - 1, 'the first Enter goes to a hit from here on, not at the top (line ' + await hit() + ', view ' + start + ')');
    await sleep(500);      // the late repaint is what took the keyboard
    const one = await st();
    ok(one.at === 'findInput', 'the keyboard stays in Find (' + one.at + ')');
    await kb.press('Backspace'); await kb.type('e'); await sleep(200);
    ok((await st()).find === 'the' && await text() === orig, 'Backspace and a letter change the search, not the document');

    // Replace: this hit, then on to the next, though the new text holds the old.
    await kb.press('Enter'); await sleep(400);
    await page.evaluate(() => { document.getElementById('replaceInput').value = 'then'; });
    const starts = await page.evaluate(() => findState.matches.map(m => m.start));
    const i = (await st()).i;
    for (let n = 0; n < 2; n++) { await chord('Control', 'Enter'); await settled(page); }
    const want = orig.slice(0, starts[i]) + 'then' + orig.slice(starts[i] + 3, starts[i + 1]) + 'then' + orig.slice(starts[i + 1] + 3);
    ok(await text() === want, 'Ctrl+Enter twice replaces this hit and the next one');
    ok((await st()).i === i + 2, 'and goes on to the one after');

    const before = await top();
    await kb.down('Alt'); await kb.press('Enter'); await kb.up('Alt'); await settled(page);
    ok(await text() === want.replace(/the/gi, 'then'), 'Replace All replaces every hit');
    ok(Math.abs(await top() - before) < 40, 'and stays where the reader is (line ' + before + ' -> ' + await top() + ')');
    await kb.press('Escape');
    for (let n = 0; n < 3; n++) { await chord('Control', 'z'); await settled(page); }
    ok(await text() === orig, 'undo gives the document back');
    // The last undo is of the first replacement, which can be a page back.
    ok(Math.abs(await top() - before) < 100, 'and stays there too (line ' + await top() + ')');

    // Escape leaves the hit selected.
    await chord('Control', 'f'); await sleep(200); await kb.press('Enter'); await sleep(400); await kb.press('Escape');
    const picked = await untilPage(page, () => (state.mode === 'source'
        ? sourceEditor.value.slice(sourceEditor.selectionStart, sourceEditor.selectionEnd) : getSelection().toString()).toLowerCase() === 'the', 2000);
    ok(picked, 'Escape leaves the hit selected in the document');
});

// Replace and Replace All, driven from the Find bar the way a writer uses it: type the
// query and the replacement, click the button, read back what would be saved.
//
//   - offsets survive characters whose lowercase is longer ('İ' -> 'i̇'): matching on a
//     lowercased copy shifted every later match and Replace All wrote "cdog" into the text
//   - Replace All is one pass: splicing per match was quadratic (213 ms for 234 matches
//     in 206 KB, seconds at 1 MB)
//   - Source's "Ln" comes from CodeMirror's own line index and agrees with the text
group('Find and Replace', { width: 1400, host: true }, async ({ page, info, ok: assert }) => {
    async function typeInto(page, sel, text) {
        await page.click(sel);
        await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control');
        await page.keyboard.press('Backspace');
        await page.keyboard.type(text);
    }

    async function replaceAllFromBar(page, query, rep) {
        await page.evaluate(() => openFindBar('', true));
        await settled(page);
        await typeInto(page, '#findInput', query);
        await typeInto(page, '#replaceInput', rep);
        await settled(page);
        const t0 = Date.now();
        await page.click('#findReplaceAll');
        await settled(page);
        return Date.now() - t0;
    }

    /** Last "Ln" the page sent the host: stats:words,chars,rt,dirty,lines,caretLine,... */
    async function lastStats(page) {
        return page.evaluate(() => {
            const s = (window.__sent || []).filter(m => m.startsWith('stats:')).pop() || '';
            const p = s.slice(6).split(',');
            return { lines: +p[4], line: +p[5] };
        });
    }
    // Stand in for the host so the stats messages can be read back.

    const doc = 'İstanbul cat cat.\n\nThe Cat sat on the mat.';
    const want = 'İstanbul dog dog.\n\nThe dog sat on the mat.';

    for (const mode of ['wysiwyg', 'source']) {
        console.log('\n=== Replace All after İ (' + mode + ') ===');
        await page.evaluate((m) => loadMarkdownContent(m), doc);
        await page.evaluate((m) => handleCommand('view_set:mode:' + m), mode);
        await settled(page);
        await replaceAllFromBar(page, 'cat', 'dog');
        const got = await page.evaluate(() => getMarkdownContent(false));
        assert(got === want, 'text is replaced, nothing around it damaged (got ' + JSON.stringify(got) + ')');
        const status = await page.evaluate(() => (document.getElementById('findStatus') || {}).textContent || '');
        assert(/Replaced 3/.test(status), 'reports 3 replaced (' + status + ')');
        await page.evaluate(() => { try { closeFindBar(); } catch (e) {} });
    }

    // Every letter typed in Source ran the search again, and that put the keyboard in the bar's box:
    // the first letter went into the text and the rest into Find (2026-12-26).
    console.log('\n=== Typing in the text with the bar open ===');
    for (const mode of ['wysiwyg', 'source']) {
        await page.evaluate((m) => loadMarkdownContent(m), doc);
        await page.evaluate((m) => handleCommand('view_set:mode:' + m), mode);
        await settled(page);
        await page.evaluate(() => { document.getElementById('findInput').value = ''; openFindBar('cat'); });
        const at = await page.evaluate(() => {
            const r = (state.mode === 'source' ? document.querySelector('.cm-line') : editor.querySelector('.block')).getBoundingClientRect();
            return { x: r.left + 20, y: r.top + r.height / 2 };
        });
        await page.mouse.click(at.x, at.y);
        await page.keyboard.press('Home');
        await page.keyboard.type('a cat, ', { delay: 50 });
        await page.waitForFunction(() => findState.matches.length === 4, { timeout: 3000 }).catch(() => {});
        await page.keyboard.type('or so ', { delay: 50 });
        const now = await page.evaluate(() => [getMarkdownContent(false), document.getElementById('findInput').value, findState.matches.length]);
        assert(now[0] === 'a cat, or so ' + doc && now[1] === 'cat', mode + ': all of it is in the text (' + JSON.stringify(now.slice(0, 2)) + ')');
        assert(now[2] === 4, mode + ': and the new match is counted (' + now[2] + ' of 4)');
        await page.evaluate(() => closeFindBar());
    }

    // Opening Find makes sure for a moment that its box has the keyboard. On a busy PC a click in the text came
    // inside that moment, and everything typed went into the box. The frames are held back here to make it so.
    console.log('\n=== A click in the text straight after Find opens ===');
    for (const mode of ['wysiwyg', 'source']) {
        await page.evaluate((m) => loadMarkdownContent(m), doc);
        await page.evaluate((m) => handleCommand('view_set:mode:' + m), mode);
        await settled(page);
        const at = await page.evaluate(() => {
            const r = (state.mode === 'source' ? document.querySelector('.cm-line') : editor.querySelector('.block')).getBoundingClientRect();
            window.__frame = window.requestAnimationFrame;
            window.requestAnimationFrame = (f) => setTimeout(() => window.__frame.call(window, f), 150);
            document.getElementById('findInput').value = '';
            openFindBar('cat');
            return { x: r.left + 20, y: r.top + r.height / 2 };
        });
        await page.mouse.click(at.x, at.y);
        await new Promise(r => setTimeout(r, 450));     // longer than the moment lasts
        await page.keyboard.press('Home');
        await page.keyboard.type('so ');
        const now = await page.evaluate(() => { window.requestAnimationFrame = window.__frame; return [getMarkdownContent(false), document.getElementById('findInput').value]; });
        assert(now[0] === 'so ' + doc && now[1] === 'cat', mode + ': the click keeps the keyboard in the text (' + JSON.stringify(now) + ')');
        await page.evaluate(() => closeFindBar());
    }

    // The search that follows the last letter in Find took the keyboard back from a click in the text; and Enter
    // there went to the next hit, and the letters after it into Find. Both found by random editing.
    console.log('\n=== A click in the text before Find has searched, and Enter there ===');
    for (const mode of ['wysiwyg', 'source']) {
        await page.evaluate((m) => loadMarkdownContent(m), doc);
        await page.evaluate((m) => handleCommand('view_set:mode:' + m), mode);
        await settled(page);
        const at = await page.evaluate(() => {
            const r = (state.mode === 'source' ? document.querySelector('.cm-line') : editor.querySelector('.block')).getBoundingClientRect();
            document.getElementById('findInput').value = '';
            openFindBar('');
            return { x: r.left + 20, y: r.top + r.height / 2 };
        });
        await page.keyboard.type('cat');
        await page.mouse.click(at.x, at.y);
        await new Promise(r => setTimeout(r, 200));
        await page.keyboard.press('Home');
        await page.keyboard.type('so');
        await page.keyboard.press('Enter');
        await page.keyboard.type('on ');
        const now = await page.evaluate(() => [getMarkdownContent(false), document.getElementById('findInput').value]);
        if (mode === 'wysiwyg') {       // Down goes to the next hit (README, Search mode), and the keyboard stays in the text
            await page.keyboard.press('ArrowDown');
            await new Promise(r => setTimeout(r, 300));
            assert(await page.evaluate(() => document.activeElement === editor), 'after Down to the next hit the keyboard is still in the text');
        }
        assert(now[0] === 'so\non ' + doc && now[1] === 'cat', mode + ': letters and Enter go into the text (' + JSON.stringify(now) + ')');
        await page.evaluate(() => closeFindBar());
    }

    console.log('\n=== What counts as a match ===');
    const hits = (text, q, opts) => page.evaluate((t, q, o) => findAllIndices(t, q, o || {}).map(m => m.start).join(), text, q, opts);
    assert(await hits('cat catalog cat', 'cat', { wholeWord: true }) === '0,12', 'Whole word leaves out "catalog"');
    assert(await hits('Cat cat', 'cat', { matchCase: true }) === '4', 'Match case leaves out "Cat"');
    assert(await hits('a.b axb (c) (c)', '(c)') === '8,12', 'signs in the search are only signs');
    assert(await hits('İ cat catalog', 'cat', { wholeWord: true }) === '2', 'a letter that changes length in lower case does not shift the match');

    // Down gave the keyboard to Find and back, and the letter after it went to the top of the lines on the
    // page, hundreds of lines away and out of sight. Found by random editing.
    console.log('\n=== Down to the next hit in a long file, then a letter at once ===');
    await page.evaluate((m) => { handleCommand('view_set:mode:wysiwyg'); loadMarkdownContent(m); },
        Array.from({ length: 2400 }, (_, i) => 'L' + i + ' a line with the word cat in it').join('\n'));
    for (const layout of ['pages', 'page', 'scroll']) {
        await setLayout(page, layout);
        await page.evaluate(() => goToModelBlock(1400));
        await settled(page);
        await page.evaluate(() => { document.getElementById('findInput').value = ''; openFindBar(''); });
        await page.keyboard.type('cat');
        await new Promise(r => setTimeout(r, 300));
        const at = await page.evaluate(() => {
            const r = [...editor.querySelectorAll('.block')].map(b => b.getBoundingClientRect())
                .find(b => b.top > 200 && b.top < 600 && b.left >= 0 && b.left < innerWidth - 100);
            return { x: r.left + 30, y: r.top + r.height / 2 };
        });
        await page.mouse.click(at.x, at.y);
        await settled(page);
        await page.keyboard.press('ArrowDown');
        const hit = await page.evaluate(() => markdownOffsetToBlock(findState.matches[findState.index].start).blockIndex);
        await page.keyboard.press('Q');
        const typedOn = await page.evaluate(() => DocumentModel.blocks.findIndex(b => b.raw.includes('Q')));
        assert(hit > 1000 && typedOn === hit, layout + ': the letter lands on the hit (line ' + typedOn + ', hit ' + hit + ')');
        await page.evaluate(() => closeFindBar());
        await settled(page);
        // The hit is painted again when the page has turned, and was selected again: the next letter replaced it.
        await page.evaluate(() => { openFindBar(''); keyboardToText(); });
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Home');
        await new Promise(r => setTimeout(r, 300));
        assert(await page.evaluate(() => getSelection().isCollapsed), layout + ': a key pressed after Down is not undone when the hit is painted again');
        await page.keyboard.press('ArrowRight');
        await page.keyboard.down('Control'); await page.keyboard.press('KeyZ'); await page.keyboard.up('Control');
        await page.evaluate(() => closeFindBar());
        await settled(page);
    }
    await setLayout(page, 'scroll');

    // The search runs 60 ms after the last letter in Find, and took the focus back to Find: a
    // replacement typed at once went into the wrong box (seen on a busy PC, 2026-12-24).
    console.log('\n=== Replace typed at once after Find ===');
    for (const mode of ['wysiwyg', 'source']) {
        await page.evaluate((m) => loadMarkdownContent(m), doc);
        await page.evaluate((m) => handleCommand('view_set:mode:' + m), mode);
        await settled(page);
        await page.evaluate(() => openFindBar('', true));
        await typeInto(page, '#findInput', 'cat');
        await page.focus('#replaceInput');
        await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control');
        await page.keyboard.type('longer word', { delay: 25 });
        await settled(page);
        const boxes = await page.evaluate(() => [document.getElementById('findInput').value, document.getElementById('replaceInput').value]);
        assert(boxes[0] === 'cat' && boxes[1] === 'longer word', mode + ': each box has what was typed in it (' + boxes.join(' | ') + ')');
        await page.evaluate(() => { try { closeFindBar(); } catch (e) {} });
    }

    console.log('\n=== Replace All on the large fixture (source) ===');
    const md = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8');
    await page.evaluate((m) => loadMarkdownContent(m), md);
    await page.evaluate(() => handleCommand('view_set:mode:source'));
    await settled(page);
    const n = (md.match(/the/gi) || []).length;
    const ms = await replaceAllFromBar(page, 'the', 'THE');
    const big = await page.evaluate(() => getMarkdownContent(false));
    const expect = md.replace(/\r\n?/g, '\n').replace(/the/gi, 'THE');
    assert(big === expect, n + ' replacements match a plain regex replace');
    info('click to settled: ' + ms + ' ms for ' + n + ' matches in ' + md.length + ' chars');
    await page.evaluate(() => { try { closeFindBar(); } catch (e) {} });

    console.log('\n=== Source Ln follows the caret ===');
    await page.click('#source-cm .cm-content');
    await page.keyboard.down('Control'); await page.keyboard.press('End'); await page.keyboard.up('Control');
    await settled(page);
    const total = big.split('\n').length;
    let s = await lastStats(page);
    assert(s.lines === total, 'total lines ' + s.lines + ' = text ' + total);
    assert(s.line === total, 'Ctrl+End: Ln ' + s.line + ' = last line ' + total);
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowUp');
    await settled(page);
    s = await lastStats(page);
    const pos = await page.evaluate(() => sourceEditor.selectionStart);
    const byText = big.slice(0, pos).split('\n').length;
    assert(s.line === byText, 'after 5 x Up: Ln ' + s.line + ' = counted from the text ' + byText);
    assert(s.line < total, 'Ln moved up from the last line');
    const perMove = await page.evaluate(() => {
        const t = performance.now();
        for (let i = 0; i < 50; i++) getCaretLineNumber();
        return (performance.now() - t) / 50;
    });
    info('caret line in Source: ' + perMove.toFixed(2) + ' ms a call');

    console.log('\n=== Preview Ln follows a scroll, without re-reading the text ===');
    // The caret line only moved, so the stats pass keeps its content cache: scrolling
    // used to throw it away and re-join the whole document every pass.
    await page.evaluate((m) => loadMarkdownContent(m), md);
    await page.evaluate(() => handleCommand('view_set:mode:wysiwyg'));
    await settled(page);
    const virt = await page.evaluate(() => !!DocumentModel.virtEnabled);
    info('virtualized: ' + virt);
    await page.evaluate(() => { try { window.getSelection().removeAllRanges(); } catch (e) {} });
    await page.evaluate(() => { _contentCache = getMarkdownContent(false) + '\nkept'; window.__sent.length = 0; });
    const before = (await lastStats(page)).line;
    for (let i = 1; i <= 6; i++) {
        await page.evaluate((k) => {
            const c = document.getElementById('main-container');
            c.scrollTop = k * c.scrollHeight / 10;
        }, i);
        await settled(page);
    }
    info('scrollTop ' + await page.evaluate(() => document.getElementById('main-container').scrollTop | 0));
    await new Promise(r => setTimeout(r, 900));
    const after = await lastStats(page);
    assert(after.line > 1 && after.line !== before, 'Ln moved with the scroll (' + before + ' -> ' + after.line + ')');
    // Read at the scroll itself, before the lines there are drawn.
    const atOnce = await page.evaluate(() => { const c = document.getElementById('main-container'); return [2, 7, 4].map(k => { c.scrollTop = k * c.scrollHeight / 10; return getCaretLineNumber(); }); });
    assert(atOnce.every(n => n > 100), 'and is never 1 on the way (' + atOnce.join(', ') + ')');
    assert(await page.evaluate(() => String(_contentCache).endsWith('\nkept')), 'content cache kept while scrolling');
    await page.evaluate(() => { _contentCache = null; });
});

// Stepping through search results without the sidebar, and the two options that shape them.
//
//   - Up and Down move to the previous and next hit while reading, with focus on the
//     document and the sidebar shut
//   - they do nothing in an editable mode, and nothing while typing into a field
//   - ',' '.' '<' '>' are not shortcuts anywhere: they collided with ordinary typing, and
//     an editor that sometimes eats a full stop is worse than one with fewer shortcuts
//   - match case and whole word are reachable from the sidebar and change the result count
//   - the sidebar buttons and the Ctrl+F checkboxes are one setting, not two
//
// Browser tier on purpose: all of it is page behaviour, and a few seconds means it can be
// run on every change rather than once at the end.
group('Keys while searching', { width: 1400 }, async ({ page, info, ok: assert }) => {
    /** A real key press on the document, the way a reader produces one. */
    async function pressOnEditor(page, key) {
        await page.evaluate((k) => {
            const ed = document.getElementById('editor');
            ed.focus({ preventScroll: true });
            ed.dispatchEvent(new KeyboardEvent('keydown', {
                key: k, bubbles: true, cancelable: true
            }));
        }, key);
    }
    const md = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8');
    await page.evaluate((m) => loadMarkdownContent(m), md);
    await settled(page);

    console.log('\n=== stepping with Up and Down while reading ===');
    await page.evaluate(() => handleCommand('view_set:mode:reader'));
    await settled(page);
    // Search the way the sidebar does, then shut the sidebar entirely.
    await page.evaluate(() => {
        runFind('scroll marker', false, { navigate: false });
        const sb = document.getElementById('sidebar');
        if (sb) sb.classList.add('collapsed');
    });
    await settled(page);

    const total = await page.evaluate(() => findState.matches.length);
    info(total + ' matches, sidebar collapsed, focus on the document');
    assert(total > 5, 'there is something to step through (' + total + ')');

    await page.evaluate(() => window.findJumpTo(0));
    await settled(page);

    const seen = [await page.evaluate(() => findState.index)];
    for (let i = 0; i < 3; i++) {
        await pressOnEditor(page, 'ArrowDown');
        await settled(page);
        seen.push(await page.evaluate(() => findState.index));
    }
    info('forward: ' + JSON.stringify(seen));
    assert(seen[1] === seen[0] + 1 && seen[2] === seen[1] + 1 && seen[3] === seen[2] + 1,
        'Down moves to the next match, every time');

    const back = [];
    for (let i = 0; i < 2; i++) {
        await pressOnEditor(page, 'ArrowUp');
        await settled(page);
        back.push(await page.evaluate(() => findState.index));
    }
    info('back: ' + JSON.stringify(back));
    assert(back[0] === seen[3] - 1 && back[1] === back[0] - 1,
        'Up moves to the previous match');

    // The reader is looking at the match, not at wherever they were.
    const onScreen = await page.evaluate(() => {
        const hl = CSS.highlights.get('typozen-find-current');
        return { marked: hl ? hl.size : 0, index: findState.index };
    });
    assert(onScreen.marked === 1,
        'the match it stepped to is the one marked as current (' + onScreen.marked + ')');

    console.log('\n=== an arrow is an arrow everywhere else ===');
    // Product rule (README): with live search hits, Up/Down step matches in Preview
    // as well as Reader — only Source / INPUT / TEXTAREA keep arrows for the caret.
    await page.evaluate(() => handleCommand('view_set:mode:preview'));
    await settled(page);
    const before = await page.evaluate(() => findState.index);
    await pressOnEditor(page, 'ArrowDown');
    await settled(page);
    const after = await page.evaluate(() => findState.index);
    assert(after === before + 1,
        'Down steps the next match in Preview search mode (' +
        before + ' -> ' + after + ')');

    // The reason the punctuation keys were removed: they were shortcuts everywhere, so
    // typing one into any field ran a command instead of entering a character.
    const typed = await page.evaluate(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        handleCommand('view_set:mode:reader');
        await sleep(400);
        const input = document.getElementById('sidebarSearchInput');
        input.value = '';
        input.focus();
        const idxBefore = findState.index;
        for (const ch of ['a', ',', '.', 'b']) {
            input.dispatchEvent(new KeyboardEvent('keydown',
                { key: ch, bubbles: true, cancelable: true }));
            // A keydown nobody cancels is what puts the character in the field.
            input.value += ch;
            await sleep(80);
        }
        return { value: input.value, idxBefore: idxBefore, idxAfter: findState.index };
    });
    info('typed into the search box while reading: ' + JSON.stringify(typed.value));
    assert(typed.value === 'a,.b',
        'punctuation typed into a field stays in the field (' + typed.value + ')');
    assert(typed.idxAfter === typed.idxBefore,
        'and moves no match (' + typed.idxBefore + ' -> ' + typed.idxAfter + ')');

    console.log('\n=== match case and whole word ===');
    await page.evaluate(() => {
        const sb = document.getElementById('sidebar');
        if (sb) sb.classList.remove('collapsed');
        handleCommand('view_set:mode:reader');
    });
    await settled(page);

    const opts = await page.evaluate(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const input = document.getElementById('sidebarSearchInput');
        const mcBtn = document.getElementById('sidebarMatchCase');
        const wwBtn = document.getElementById('sidebarWholeWord');
        const mcBox = document.getElementById('findMatchCase');
        const wwBox = document.getElementById('findWholeWord');
        wireSidebarSearch();

        const out = { present: !!(mcBtn && wwBtn) };
        if (!out.present) return out;

        // "Section" appears capitalised in headings; "section" lower case does not.
        input.value = 'section';
        runFind(input.value, false, { navigate: false });
        out.insensitive = findState.matches.length;

        mcBtn.click();
        for(let w = 0; w < 40 && findState.matches.length === out.insensitive; w++) await sleep(50);
        out.caseSensitive = findState.matches.length;
        out.boxFollowed = !!mcBox.checked;
        out.pressed = mcBtn.getAttribute('aria-pressed');

        mcBtn.click();
        for(let w = 0; w < 40 && findState.matches.length === out.caseSensitive; w++) await sleep(50);

        // "row" occurs 2147 times alone and 140 times inside a longer word, so the
        // count has to move. "column" does not -- it only ever appears whole in this
        // fixture, and a test that cannot tell the option from a no-op passes either way.
        input.value = 'row';
        runFind(input.value, false, { navigate: false });
        out.anySubstring = findState.matches.length;
        wwBtn.click();
        for(let w = 0; w < 40 && findState.matches.length === out.anySubstring; w++) await sleep(50);
        out.wholeWordOnly = findState.matches.length;
        out.wwBoxFollowed = !!wwBox.checked;

        // The find bar is the same setting seen from the other side.
        wwBox.checked = false;
        wwBox.dispatchEvent(new Event('change', { bubbles: true }));
        await sleep(50);
        out.buttonFollowedBox = wwBtn.getAttribute('aria-pressed');
        return out;
    });

    assert(opts.present, 'the sidebar offers match case and whole word');
    info('"section": ' + opts.insensitive + ' any case, ' + opts.caseSensitive + ' exact');
    assert(opts.caseSensitive < opts.insensitive,
        'match case narrows the results (' + opts.insensitive + ' -> ' + opts.caseSensitive + ')');
    assert(opts.boxFollowed && opts.pressed === 'true',
        'and it is the same setting the Ctrl+F bar holds');
    info('"row": ' + opts.anySubstring + ' anywhere, ' + opts.wholeWordOnly + ' whole word');
    assert(opts.wholeWordOnly < opts.anySubstring,
        'whole word narrows the results (' + opts.anySubstring + ' -> ' + opts.wholeWordOnly + ')');
    assert(opts.wwBoxFollowed, 'whole word reaches the find bar too');
    assert(opts.buttonFollowedBox === 'false',
        'and changing it in the find bar shows in the sidebar');

    console.log('\n=== Space turns the page in Reader while hits are showing ===');
    // Same key path as a book: Reader sets contenteditable false, and Pages is on.
    // The mode change remounts the document, so the search has to be run after it settles.
    await page.evaluate(() => handleCommand('view_set:mode:reader'));
    await settled(page);
    await page.waitForFunction(() => typeof PageMap !== 'undefined' && PageMap.count() > 1, { timeout: 8000 });
    const beforeTurn = await page.evaluate(() => {
        const mc = document.getElementById('findMatchCase');
        const ww = document.getElementById('findWholeWord');
        if (mc && mc.checked) { mc.checked = false; mc.dispatchEvent(new Event('change', { bubbles: true })); }
        if (ww && ww.checked) { ww.checked = false; ww.dispatchEvent(new Event('change', { bubbles: true })); }
        const sb = document.getElementById('sidebar');
        if (sb) sb.classList.add('collapsed');
        runFind('row', false, { navigate: false });
        document.getElementById('editor').focus({ preventScroll: true });
        return {
            page: PageMap.current(), hit: findState.index, hits: findState.matches.length,
            editable: document.getElementById('editor').isContentEditable
        };
    });
    assert(beforeTurn.hits > 0 && beforeTurn.editable === false,
        'Reader, Pages, with hits (' + beforeTurn.hits + ', editable ' + beforeTurn.editable + ')');
    await page.keyboard.press('Space');
    await settled(page);
    const afterSpace = await page.evaluate(() => ({ page: PageMap.current(), hit: findState.index }));
    assert(afterSpace.page === beforeTurn.page + 1 && afterSpace.hit === beforeTurn.hit,
        'Space turns one page and stays on the same hit (' + beforeTurn.page + ' -> ' + afterSpace.page + ', hit ' + afterSpace.hit + ')');
    await new Promise(r => setTimeout(r, 120));
    await page.keyboard.down('Shift');
    await page.keyboard.press('Space');
    await page.keyboard.up('Shift');
    await settled(page);
    const afterBack = await page.evaluate(() => PageMap.current());
    assert(afterBack === beforeTurn.page,
        'Shift+Space turns back (' + afterBack + ')');

    await page.evaluate(() => handleCommand('view_set:mode:preview'));
    await settled(page);
    const previewBefore = await page.evaluate(() => PageMap.current());
    await page.keyboard.press('Space');
    await settled(page);
    const previewAfter = await page.evaluate(() => PageMap.current());
    assert(previewAfter === previewBefore,
        'in Preview, Space with hits does not turn the page (' + previewBefore + ' -> ' + previewAfter + ')');
});

// Search mode keeps Up/Down after the sidebar and the Find bar are both closed.
// The notice is the warning, and Clear search is the way out.
group('The search notice', { width: 1100, height: 800 }, async ({ page, ok: assert }) => {
    async function notice(page) {
        return page.evaluate(() => {
            const el = document.getElementById('searchModeNotice');
            const text = document.getElementById('searchModeNoticeText');
            const bar = document.getElementById('findBar');
            const side = document.getElementById('sidebar');
            const cs = el ? getComputedStyle(el) : null;
            return {
                hidden: !el || !!el.hidden,
                display: cs ? cs.display : '',
                text: text ? text.textContent : '',
                matches: (findState.matches && findState.matches.length) || 0,
                findOpen: !!(bar && bar.classList.contains('open')),
                sidebarCollapsed: !!(side && side.classList.contains('collapsed')),
                sideValue: (document.getElementById('sidebarSearchInput') || {}).value || '',
                findValue: (document.getElementById('findInput') || {}).value || '',
                mode: state.mode,
                paged: !!(state.pageAdvance && typeof isPaginatedLayout === 'function' && isPaginatedLayout())
            };
        });
    }
    await page.waitForFunction(() => typeof handleCommand === 'function' && typeof runFind === 'function', { timeout: 15000 });

    await page.evaluate(() => loadMarkdownContent('alpha one\nbeta\nalpha two\n'));
    await settled(page);

    let n = await notice(page);
    assert(n.hidden && n.display === 'none', 'no notice before a search (' + n.display + ')');

    await page.evaluate(() => runFind('zzzz-no-such', false, { navigate: false }));
    await settled(page);
    n = await notice(page);
    assert(n.matches === 0 && n.hidden, 'a query with no hits is not search mode');

    // The ZenSeek path: query filled, sidebar shut, Find bar hidden, matches live.
    await page.evaluate(() => {
        document.getElementById('sidebarSearchInput').value = 'alpha';
        document.getElementById('findInput').value = 'alpha';
        document.getElementById('sidebar').classList.add('collapsed');
        runFind('alpha', false, { navigate: false });
        hideFindBarChrome();
    });
    await settled(page);
    n = await notice(page);
    assert(n.matches === 2, 'two hits (' + n.matches + ')');
    assert(n.sidebarCollapsed && !n.findOpen, 'sidebar shut and Find bar closed');
    assert(!n.hidden && n.display === 'flex', 'notice is on screen (hidden=' + n.hidden + ' display=' + n.display + ')');
    assert(n.text.indexOf('Up and Down step through matches') >= 0, 'Preview names the keys (' + n.text + ')');
    assert(n.text.indexOf('1/2') >= 0, 'notice shows which hit (' + n.text + ')');
    assert(!n.paged ? n.text.indexOf('Left and Right') < 0 : true,
        'scroll Preview does not claim Left and Right page (' + n.text + ')');

    await page.evaluate(() => handleCommand('view_set:mode:reader'));
    await settled(page);
    n = await notice(page);
    assert(n.mode === 'reader' && n.paged, 'Reader is paginated');
    assert(!n.hidden && n.text.indexOf('Up and Down step through matches') >= 0
        && n.text.indexOf('Left and Right turn the page') >= 0,
        'Reader names both key changes (' + n.text + ')');

    await page.evaluate(() => handleCommand('view_set:mode:source'));
    await settled(page);
    n = await notice(page);
    assert(n.mode === 'source' && !n.hidden, 'Source still shows that search mode is on');
    assert(n.text.indexOf('Up and Down') < 0 && n.text.indexOf('Search mode') === 0,
        'Source does not claim arrows step matches (' + n.text + ')');

    await page.evaluate(() => handleCommand('view_set:mode:preview'));
    await settled(page);
    // A caret in "be|ta" before Clear search. In 0.20.2 Clear put it at the start of
    // the reading line, so the next letter went somewhere the reader was not.
    const betaPt = await page.evaluate(() => {
        const b = Array.from(editor.querySelectorAll('.block')).find(x => x.textContent === 'beta');
        const t = document.createTreeWalker(b, NodeFilter.SHOW_TEXT).nextNode();
        const r = document.createRange(); r.setStart(t, 2); r.collapse(true);
        const q = r.getBoundingClientRect();
        return { x: q.left + 1, y: q.top + q.height / 2 };
    });
    await page.mouse.click(betaPt.x, betaPt.y);
    await settled(page);
    await page.click('#searchModeNoticeClear');
    await settled(page);
    await page.keyboard.type('Q');
    const typed = await page.evaluate(() => getMarkdownContent(false));
    assert(/^alpha one\nbeQta\nalpha two/.test(typed),
        'Clear search keeps the caret where it was (' + JSON.stringify(typed) + ')');
    await page.keyboard.press('Backspace');
    n = await notice(page);
    assert(n.matches === 0 && n.hidden, 'Clear search leaves search mode');
    assert(n.sideValue === '' && n.findValue === '',
        'both query fields are empty (' + JSON.stringify(n.sideValue) + ' / ' + JSON.stringify(n.findValue) + ')');

    const after = await page.evaluate(() => {
        const ed = document.getElementById('editor');
        ed.focus();
        const before = findState.index;
        ed.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        return { before: before, after: findState.index, matches: findState.matches.length };
    });
    assert(after.matches === 0 && after.after === after.before,
        'Down after clearing does not step a hit (' + after.before + ' -> ' + after.after + ')');

    // ---- Inside TypoZen: the status bar says it, not a notice over the text ----
    // (Ed, 2026-12-02.) The page sends the line to the host; its own notice only stands
    // in while the host reports the status bar is not on screen.
    const posts = () => page.evaluate(() => window.__posted.slice());
    await page.evaluate(() => {
        window.__posted = [];
        window.postMsg = (m) => { window.__posted.push(String(m)); };
        handleCommand('statusbar_shown:1');
        document.getElementById('sidebarSearchInput').value = 'alpha';
        document.getElementById('findInput').value = 'alpha';
        runFind('alpha', false, { navigate: false });
        hideFindBarChrome();
    });
    await settled(page);
    n = await notice(page);
    let sent = (await posts()).filter(m => m.startsWith('search_mode:'));
    assert(n.matches === 2 && n.hidden, 'status bar up: no notice on the page (hidden=' + n.hidden + ')');
    assert(sent.length > 0 && sent[sent.length - 1] === 'search_mode:Search mode 1/2 · Up and Down step through matches',
        'the line goes to the status bar (' + JSON.stringify(sent[sent.length - 1]) + ')');

    const before = sent.length;
    await page.evaluate(() => { syncSearchModeNotice(); syncSearchModeNotice(); });
    sent = (await posts()).filter(m => m.startsWith('search_mode:'));
    assert(sent.length === before, 'an unchanged line is not sent again (' + before + ' -> ' + sent.length + ')');

    await page.evaluate(() => findStep(1));
    await settled(page);
    sent = (await posts()).filter(m => m.startsWith('search_mode:'));
    assert(/^search_mode:Search mode 2\/2 /.test(sent[sent.length - 1] || ''),
        'stepping to the next hit updates the status bar (' + JSON.stringify(sent[sent.length - 1]) + ')');

    await page.evaluate(() => handleCommand('statusbar_shown:0'));
    await settled(page);
    n = await notice(page);
    const box = await page.evaluate(() => {
        const r = document.getElementById('searchModeNotice').getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, right: r.right, vw: innerWidth, vh: innerHeight };
    });
    assert(!n.hidden && n.display === 'flex', 'status bar hidden: the page stands in with its notice');
    assert(box.top > box.vh / 2 && box.right > box.vw - 40,
        'the stand-in sits in the bottom corner, not over the top of the text (' + JSON.stringify(box) + ')');

    await page.evaluate(() => handleCommand('statusbar_shown:1'));
    n = await notice(page);
    assert(n.hidden, 'status bar back: the page notice goes again');

    // Clear search from the status bar (cmd:clear_search) keeps the caret, like the button.
    const betaPt2 = await page.evaluate(() => {
        const b = Array.from(editor.querySelectorAll('.block')).find(x => x.textContent === 'beta');
        const t = document.createTreeWalker(b, NodeFilter.SHOW_TEXT).nextNode();
        const r = document.createRange(); r.setStart(t, 2); r.collapse(true);
        const q = r.getBoundingClientRect();
        return { x: q.left + 1, y: q.top + q.height / 2 };
    });
    await page.mouse.click(betaPt2.x, betaPt2.y);
    await settled(page);
    await page.evaluate(() => handleCommand('clear_search'));
    await settled(page);
    await page.keyboard.type('Q');
    const typed2 = await page.evaluate(() => getMarkdownContent(false));
    assert(/^alpha one\nbeQta\nalpha two/.test(typed2),
        'status-bar Clear search keeps the caret where it was (' + JSON.stringify(typed2) + ')');
    sent = (await posts()).filter(m => m.startsWith('search_mode:'));
    n = await notice(page);
    assert(n.matches === 0 && sent[sent.length - 1] === 'search_mode:',
        'Clear search tells the status bar it is over (' + JSON.stringify(sent[sent.length - 1]) + ')');
});

// The Search panel's results, by the keys and the mouse a reader uses.
//
// A row is a line that has a match, not a match: "the" made ten rows of line 35, all alike. It
// starts with where it is and says what the page says, without the Markdown. Large document
// first, two pages before the easier layouts.
group('The results list', { width: 1300, height: 850 }, async ({ page, ok, info }) => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    await page.waitForFunction(() => typeof handleCommand === 'function');
    const open = async (md, layout) => {
        await page.evaluate((m, c) => {
            exitSearchMode(); handleCommand('view_set:mode:preview');
            handleCommand(c);
            loadMarkdownContent(m); switchTab('search');
        }, md, layoutCmd(layout));
        await wait(500);
    };
    const type = async (q) => {
        await page.click('#sidebarSearchInput');
        await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control');
        await page.keyboard.type(q);
        const began = Date.now();
        await page.waitForFunction(q => findState.query === q, { timeout: 5000, polling: 20 }, q);
        return Date.now() - began;
    };
    const list = () => page.evaluate(() => {
        const l = document.getElementById('search-results-list'), box = l.getBoundingClientRect();
        const rows = [...l.querySelectorAll('.search-item[data-i]')], lit = l.querySelectorAll('.search-item.active'), cur = l.querySelectorAll('strong.current');
        const r = lit[0] && lit[0].getBoundingClientRect();
        const h = CSS.highlights.get('typozen-find-current');
        return {
            rows: rows.length, where: rows.map(x => x.querySelector('.search-line').textContent),
            text: rows.slice(0, 400).map(x => x.querySelector('.search-text').textContent),
            lit: lit.length, litWhere: lit[0] && lit[0].querySelector('.search-line').textContent, current: cur.length,
            next: cur[0] && cur[0].nextSibling ? (cur[0].nextSibling.data.match(/\w+/) || [''])[0] : '',
            seen: !!r && r.top >= box.top - 1 && r.bottom <= box.bottom + 1,
            index: findState.index, matches: findState.matches.length, scroll: l.scrollTop,
            line: findState.index >= 0 ? documentLineForModelOffset(findState.matches[findState.index].start) : 0,
            painted: h ? [...h][0].toString() : '', more: !!l.querySelector('.search-more')
        };
    });

    // 3,000 paragraphs: every third has the word three times, once in bold and once in a link.
    const big = [];
    for (let i = 0; i < 3000; i++) {
        big.push(i % 3 ? 'Paragraph ' + i + ' says nothing of note.' : 'Row ' + i + ' the **harbour** wall, the [harbour](https://example.org/a) light and the harbour master.');
    }
    const doc = big.join('\n\n');

    for (const [name, layout] of [['two pages', 'pages'], ['1 column, scroll', 'scroll']]) {
        console.log('\n=== ' + name + ', 6,000 lines ===');
        await open(doc, layout);
        const took = await type('harbour');
        ok(took < 1200, 'results come as you type (' + took + ' ms after the last key)');
        ok(await page.evaluate(() => document.activeElement.id) === 'sidebarSearchInput', 'and the typing stays in the box');
        let s = await list();
        ok(s.matches === 3000 && new Set(s.where).size === s.rows, 'one row for each line', { matches: s.matches, rows: s.rows, lines: new Set(s.where).size });
        ok(!/[*\]\[]|https/.test(s.text.join('')), 'no Markdown in what a row says', s.text[0]);
        await page.keyboard.press('Enter');
        await wait(250);
        await page.evaluate(() => findJumpTo(0));
        await wait(150);
        const walked = [];
        for (let i = 0; i < 4; i++) { await page.keyboard.press('ArrowDown'); await wait(60); const n = await list(); walked.push([n.index, n.litWhere, n.next, n.lit, n.current, n.painted]); }
        ok(JSON.stringify(walked) === JSON.stringify([[1, '1', 'light', 1, 1, 'harbour'], [2, '1', 'master', 1, 1, 'harbour'], [3, '7', 'wall', 1, 1, 'harbour'], [4, '7', 'light', 1, 1, 'harbour']]),
            'Down goes to every match, in the row and in the text', walked);
        await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp'); await wait(100);
        s = await list();
        ok(s.index === 2 && s.litWhere === '1' && s.lit === 1, 'Up goes back into the row before', [s.index, s.litWhere, s.lit]);
        // Round the end: the last match is two thousand rows further than the list has drawn.
        await page.evaluate(() => findJumpTo(0));
        await page.keyboard.press('ArrowUp'); await wait(400);
        s = await list();
        ok(s.index === 2999 && +s.litWhere === s.line && s.seen && s.painted === 'harbour', 'Up from the first goes to the last, and its row is in view', [s.index, s.litWhere, s.line, s.seen, s.painted]);
        ok(await page.evaluate(d => DocumentModel.toMarkdown().trim() === d || getMarkdownContent().trim() === d, doc), 'and the document is as it was');
    }

    console.log('\n=== the text is edited ===');
    for (const mode of ['preview', 'source']) {
        await open('First line.\n\nThe harbour.\n\nMore.\n\nThe harbour wall.', 'scroll');
        await page.evaluate(m => handleCommand('view_set:mode:' + m), mode);
        await wait(300);
        await type('harbour');
        const was = (await list()).where;
        const p = await page.evaluate(() => {
            const r = (state.mode === 'source' ? document.querySelector('.cm-line') : editor.querySelector('.block')).getBoundingClientRect();
            return { x: r.left + 20, y: r.top + r.height / 2 };
        });
        await page.mouse.click(p.x, p.y);
        await page.keyboard.press('Home');
        await page.keyboard.type('A harbour'); await page.keyboard.press('Enter');
        await wait(900);
        const now = await list();
        ok(was.join() === '3,7' && now.where.join() === '1,4,8', mode + ': the list and its line numbers follow', [was, now.where]);
        await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.press('z'); await page.keyboard.up('Control');
        await wait(900);
        ok((await list()).where.join() === '3,7', mode + ': and Undo', (await list()).where);
    }

    console.log('\n=== the list itself ===');
    await open(doc, 'scroll');
    await type('harbou');
    let s = await list();
    ok(s.rows < 400, 'a long list is not all drawn at once', s.rows);
    const box = await (await page.$('#search-results-list')).boundingBox();
    await page.mouse.move(box.x + 60, box.y + 200);
    for (let i = 0; i < 40; i++) { await page.mouse.wheel({ deltaY: 1000 }); await wait(15); }
    await wait(150);
    let t = await list();
    ok(t.rows > s.rows, 'scrolling to the end adds more rows (' + s.rows + ' -> ' + t.rows + ')');
    ok(t.scroll > 5000, 'and does not go back to the top', t.scroll);
    await open(doc, 'scroll');
    await type('harbour');
    await page.evaluate(() => findJumpTo(1500)); await wait(200);
    await page.mouse.move(box.x + 60, box.y + 200);
    s = await list();
    ok(s.rows < 400 && s.seen && s.litWhere === String(s.line), 'a match in the middle is listed with the rows round it', [s.rows, s.litWhere, s.line]);
    const topRow = () => page.evaluate(() => { const l = document.getElementById('search-results-list'), b = l.getBoundingClientRect().top; const r = [...l.querySelectorAll('.search-item[data-i]')].find(x => x.getBoundingClientRect().bottom > b); return +r.dataset.i; });
    let last = await topRow(), smooth = true;
    for (let i = 0; i < 60; i++) { await page.mouse.wheel({ deltaY: -300 }); await wait(15); const n = await topRow(); if (n > last || last - n > 60) smooth = false; last = n; }
    s = await list();
    ok(smooth && last < 1100, 'scrolling back up adds the rows before, without a jump', [last, smooth]);
    ok(new Set(s.where).size === s.rows && s.where.every((w, i) => !i || +w > +s.where[i - 1]), 'each line once, in order');
    const at = await page.evaluate(() => {
        const l = document.getElementById('search-results-list'), b = l.getBoundingClientRect();
        const row = [...l.querySelectorAll('.search-item[data-i]')].find(x => x.getBoundingClientRect().top > b.top + 60);
        const hit = row.querySelectorAll('strong')[1].getBoundingClientRect();
        return { x: hit.left + 5, y: hit.top + 6, first: +row.dataset.i, where: row.querySelector('.search-line').textContent };
    });
    await page.mouse.click(at.x, at.y); await wait(300);
    t = await list();
    ok(t.litWhere === at.where && t.index === at.first, 'a click goes to that line', [t.index, at, t.litWhere]);
    ok(t.painted === 'harbour', 'and lights the match in the text', t.painted);

    // A search of a very long book: "the" from the middle of it froze the page for good (0.33.7).
    const long = Array.from({ length: 40000 }, (_, i) => 'Line ' + i + ': the cat and the dog by the door.').join('\n\n');
    const cost = await page.evaluate(m => {
        exitSearchMode(); loadMarkdownContent(m); goToModelBlock(40000);
        const t = performance.now(); searchFromHere('the'); findStep(1);
        return { ms: Math.round(performance.now() - t), matches: findState.matches.length, index: findState.index, rows: document.querySelectorAll('.search-item').length };
    }, long);
    ok(cost.matches === 120000 && cost.index > 50000 && cost.ms < 3000 && cost.rows < 400, 'a search with 120,000 matches answers, from the middle', cost);
    info(JSON.stringify(cost));

    console.log('\n=== what a row says ===');
    const cases = [
        ['## What *this* replaces', 'replaces', 'What this replaces'],
        ['- [ ] buy `oat` milk', 'milk', 'buy oat milk'],
        ['> a quoted seagull', 'seagull', 'a quoted seagull'],
        ['| Where | What |\n| --- | --- |\n| **The gutter** | a hollow ribbon |', 'ribbon', 'The gutter · a hollow ribbon'],
        ['```js\nconst **kiwi** = "|";\n```', 'kiwi', 'const **kiwi** = "|";'],
        ['see [the page](https://example.org/zebra) here', 'zebra', 'see [the page](https://example.org/zebra) here'],
        ['a <b>tag</b> & walrus', 'walrus', 'a <b>tag</b> & walrus'],
        ['**bold** at the edge', '**bold', 'bold at the edge']
    ];
    for (const [md, q, want] of cases) {
        await open('First line.\n\n' + md + '\n\nLast line.', 'scroll');
        await type(q);
        await page.waitForFunction(() => document.querySelector('.search-item'), { timeout: 3000 });
        s = await list();
        ok(s.text[0] === want && s.rows === 1, JSON.stringify(md.split('\n').pop()) + ' says ' + JSON.stringify(want), s.text);
    }
    await open('word '.repeat(4000) + 'pelican ' + 'word '.repeat(4000), 'scroll');
    await type('pelican');
    s = await list();
    ok(/pelican/.test(s.text[0]) && s.text[0].length < 260 && s.text[0].startsWith('\u2026'), 'a line of 40,000 characters shows the part with the match', s.text[0].length);

    console.log('\n=== Source ===');
    await open('# The Kestrel, a heading\n\nA kestrel in **words**', 'scroll');
    await page.evaluate(() => handleCommand('view_set:mode:source'));
    await type('kestrel');
    await page.keyboard.press('Enter'); await wait(300);
    const src = await page.evaluate(() => {
        const cur = document.querySelector('#source-cm .tz-src-hit.cur > .tzmd-h'), other = document.querySelector('#source-cm .tz-src-hit:not(.cur)');
        const css = getComputedStyle(cur), bg = v => { const d = document.createElement('i'); d.style.color = v; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; };
        return { fill: css.backgroundColor === bg('var(--accent)'), ink: css.color === bg('var(--accent-tx, #18181B)'), other: getComputedStyle(other).backgroundColor !== css.backgroundColor,
            text: document.querySelectorAll('.search-text')[1].textContent };
    });
    ok(src.fill && src.ink && src.other, 'the current match in a heading is solid, as tall as its letters', src);
    ok(src.text === 'A kestrel in **words**', 'and rows say what the Source says', src.text);

    console.log('\n=== the options ===');
    await open('The other one, then the end.', 'scroll');
    await type('the');
    const count = () => page.evaluate(() => document.getElementById('sidebarSearchCount').textContent.split('/')[1]);
    ok(await count() === '4', 'four of "the"', await count());
    ok(await page.$eval('#sidebarWholeWord', b => b.textContent.trim()) === 'Whole word' && await page.$eval('#sidebarMatchCase', b => b.textContent.trim()) === 'Match case', 'the options are in words');
    await page.click('#sidebarWholeWord');
    ok(await count() === '2', 'two are words of their own', await count());
    await page.click('#sidebarMatchCase');
    ok(await count() === '1', 'one is in small letters', await count());
    await page.click('#sidebarWholeWord'); await page.click('#sidebarMatchCase');

    // The list and the text light the same match, whatever was still on its way when it changed.
    const same = () => page.evaluate(() => {
        const r = [...CSS.highlights.get('typozen-find-current')][0], el = r.startContainer.parentElement.closest('.block');
        return [modelBlockStartLine(DocumentModel.modelIndexOfEl(el)), +document.querySelector('.search-item.active .search-line').textContent];
    });
    await open(big.slice(0, 60).join('\n\n'), 'scroll');
    await type('harbour');
    await page.keyboard.press('Enter');
    for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowDown');
    await page.click('#sidebarWholeWord');
    await wait(500);
    let two = await same();
    ok(two[0] === two[1], 'an option changed straight after a jump: one current match', two);
    await type('row');
    two = await same();
    ok(two[0] === two[1] && two[0] > 1, 'a new search starts from where the reader is, in both', two);
    await page.click('#sidebarWholeWord');
    await type('zzz');
    ok(await page.$eval('#search-results-list', l => l.textContent.trim()) === 'No matches', 'and none says so');
    await page.click('#sidebarSearchClearBtn');
    ok(await page.$eval('#search-results-list', l => l.textContent.trim()) === '', 'an empty box says nothing');
});

await finish();
