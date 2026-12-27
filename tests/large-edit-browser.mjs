/**
 * Editing a LARGE document, every layout and Source: the 4,582-line large-scroll-mixed.md, keys pressed for real.
 * Preview holds only a window of it, which is where editing breaks (page-suite.mjs).
 */
import fs from 'fs';
import path from 'path';
import { group, finish, here } from './page-suite.mjs';
import { goToLine } from './settle.mjs';
import { LAYOUTS } from './layouts.mjs';

// More edits in a LARGE document, every layout (2026-11-22): Bold over a selection of hundreds
// of lines, Enter in the middle and at the ends of the file, typing at the very start and end,
// Replace All, a chain of edits all over the file undone and redone, and Shift+Ctrl+End then
// Delete in Source. On the 4,582-line large-scroll-mixed.md, keys pressed for real.
group('More edits', { seconds: 240, width: 1300, host: true }, async ({ page, ok, quiet, doc, ctrl }) => {
    const TEXT = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '');
    const plain = (t) => t.replace(/[*_\s]+/g, '');
    const live = () => page.evaluate(() => { const s = getSelection(); if (!s || !s.rangeCount || !s.anchorNode) return 'no selection'; return document.getElementById('editor').contains(s.anchorNode) ? '' : 'caret not in the page'; });
    const undoAll = async (orig, n = 6) => { for (let i = 0; i < n && (await doc()) !== orig; i++) { await ctrl('KeyZ'); await quiet(); } return (await doc()) === orig; };
    const O = TEXT.split('\n');

    for (const [layout, cmd] of Object.entries(LAYOUTS)) {
        const load = async () => { await page.evaluate((t, c) => { setSourceDocExt('md'); handleCommand('view_set:mode:preview'); handleCommand(c); loadMarkdownContent(t); HistoryManager.resetToCurrent(); }, TEXT, cmd); await quiet(); await quiet(); };
        const clickIn = async (marker, where = 'Home') => {
            const at = await goToLine(page, marker);
            if (!at) throw new Error(layout + ': could not put the cursor on "' + marker + '"');
            await page.mouse.click(at.x, at.y); await page.keyboard.press(where); await quiet();
        };
        await load();
        const orig = await doc();

        // Bold over ~hundreds of lines: no character lost or added, bar the markers; Undo.
        await clickIn('Line 2002 of');
        await page.keyboard.down('Shift'); for (let i = 0; i < 3; i++) { await page.keyboard.press('PageDown'); await quiet(); } await page.keyboard.up('Shift');
        await ctrl('KeyB'); await quiet(); await quiet();
        const bolded = await doc();
        ok(bolded !== orig && plain(bolded) === plain(orig), layout + ': Bold over hundreds of lines changes only the markers (' + O.length + ' -> ' + bolded.split('\n').length + ' lines)');
        ok(!(await live()), layout + ': after Bold over hundreds of lines, the cursor is in the page');
        ok(await undoAll(orig), layout + ': Undo takes the Bold back');

        // Backspace, Enter and paste over a selection of hundreds of lines: the selection goes,
        // the lines above and below it stay, and Undo gives the file back.
        // The reference is typing a letter over the same selection (checked above): Backspace
        // must give that file without the letter, Enter the letter as a line break, paste the
        // letter as the pasted text.
        const selectBig = async () => { await load(); await clickIn('Line 2002 of'); await page.keyboard.down('Shift'); for (let i = 0; i < 3; i++) { await page.keyboard.press('PageDown'); await quiet(); } await page.keyboard.up('Shift'); };
        await selectBig(); await page.keyboard.type('Z'); await quiet();
        const ref = await doc();
        // Everything before and after the line the letter went on is unchanged; that line holds
        // what the key or paste put there. (Where the selection ends in a list item or quote, Enter or a
        // pasted line there takes the list's own rule, so the line itself is not compared.)
        const R = ref.split('\n'), zAt = R.findIndex(l => l.indexOf('Z') >= 0);
        const around = (t) => { const L = t.split('\n'); const tailN = R.length - zAt - 1; return L.slice(0, zAt).join('\n') === R.slice(0, zAt).join('\n') && L.slice(L.length - tailN).join('\n') === R.slice(zAt + 1).join('\n'); };
        const rest = (t) => t.split('\n').slice(zAt, t.split('\n').length - (R.length - zAt - 1)).join('\n');
        for (const [what, act, want] of [
            ['Backspace', async () => page.keyboard.press('Backspace'), (t) => around(t) && rest(t) === R[zAt].replace('Z', '')],
            ['Enter', async () => page.keyboard.press('Enter'), (t) => around(t) && rest(t).replace(/\n/g, '').replace(/^(- )+/, '') === R[zAt].replace('Z', '').replace(/^- /, '')],
            ['paste', async () => page.evaluate(() => pasteLikeCtrlV('', 'PASTED one\nPASTED two', false)), (t) => around(t) && /PASTED one/.test(rest(t)) && /PASTED two/.test(rest(t)) && rest(t).indexOf(R[zAt].replace('Z', '').replace(/^(?:- |> )/, '')) >= 0]]) {
            await selectBig();
            await act(); await quiet(); await quiet();
            const t = await doc();
            ok(want(t), layout + ': ' + what + ' over hundreds of selected lines replaces just those (' + O.length + ' -> ' + t.split('\n').length + ', typing gives ' + ref.split('\n').length + ')');
            ok(!(await live()), layout + ': after ' + what + ' over hundreds of lines, the cursor is in the page');
            ok(await undoAll(orig), layout + ': Undo gives the file back after ' + what + ' over hundreds of lines');
        }

        // Undo of a small change: the page as it was, blank lines at the end included, and only
        // the changed lines drawn again (a full reload took 250-400 ms; 2026-12-25).
        await page.evaluate(t => { loadMarkdownContent(t + '\n\n\n'); HistoryManager.resetToCurrent(); }, TEXT); await quiet(); await quiet();
        await clickIn('Line 3000 of');
        const lines = () => page.evaluate(() => DocumentModel.blocks.map(b => b.raw).join('\n'));
        const before = await lines();
        await page.evaluate(() => { document.querySelector('#editor .block').__kept = true; });
        await page.keyboard.down('Shift'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.up('Shift');
        await page.keyboard.press('Delete'); await quiet();
        ok((await lines()) !== before, layout + ': premise: Delete took part of the selected lines');
        await ctrl('KeyZ'); await quiet();
        ok((await lines()) === before, layout + ': Undo puts every line back, the blank ones at the end too');
        // (1-column draws its window again whenever lines come or go; that is a page or two.)
        if (layout !== '1-column') ok(await page.evaluate(() => Array.from(document.querySelectorAll('#editor .block')).some(b => b.__kept)), layout + ': the lines that did not change were not drawn again');

        // Enter in the middle of a line, then Backspace.
        await load(); await clickIn('Line 3000 of'); for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
        await page.keyboard.press('Enter'); await quiet();
        const split = await doc();
        ok(split.split('\n').length === O.length + 1 && split.replace(/\n/g, '') === orig.replace(/\n/g, ''), layout + ': Enter mid-line splits it, nothing else changes');
        await page.keyboard.press('Backspace'); await quiet();
        ok((await doc()) === orig, layout + ': Backspace joins it back');
        await page.keyboard.type('Z'); await quiet();
        ok((await doc()).indexOf('LineZ') >= 0 || (await doc()).split('Z').length - 1 >= 1, layout + ': the next letter lands after Enter+Backspace');

        // Ctrl+Home, type; Ctrl+End, Enter, type.
        await load(); await clickIn('Line 3000 of');
        await ctrl('Home'); await quiet(); await page.keyboard.type('Z'); await quiet();
        const head = await doc();
        ok(head === 'Z' + orig || head === orig.replace(/^(#+ )/, '$1Z'), layout + ': Ctrl+Home then a letter puts it at the very start (' + JSON.stringify(head.slice(0, 12)) + ')');
        await load(); await clickIn('Line 3000 of');
        await ctrl('End'); await quiet(); await page.keyboard.press('Enter'); await quiet(); await page.keyboard.type('Z'); await quiet();
        const tail = await doc();
        ok(tail.startsWith(orig) && /\n+Z$/.test(tail.slice(orig.length)), layout + ': Ctrl+End, Enter, a letter: a new last line (' + JSON.stringify(tail.slice(-20)) + ')');
        ok(!(await live()), layout + ': at the end of the file, the cursor is in the page');

        // A chain of edits all over the file, undone then redone.
        await load();
        const spots = ['Line 12 of', 'Line 1502 of', 'Line 2600 of', 'Line 3400 of', 'Line 4300 of', 'Line 700 of'];
        for (const s of spots) { await clickIn(s, 'End'); await page.keyboard.type(' X'); await quiet(); }
        const edited = await doc();
        ok(edited.split(' X').length - 1 === spots.length, layout + ': six edits all over the file all land (' + (edited.split(' X').length - 1) + ')');
        ok(await undoAll(orig, 30), layout + ': Undo takes all six back');
        for (let i = 0; i < 30 && (await doc()) !== edited; i++) { await ctrl('KeyY'); await quiet(); }
        ok((await doc()) === edited, layout + ': Redo puts all six back');

        // Replace All, then Undo.
        await load();
        const n = await page.evaluate(() => {
            document.getElementById('findInput').value = 'scroll marker'; document.getElementById('replaceInput').value = 'SCROLL MARKER';
            replaceAllMatches(); return getMarkdownContent(false).split('SCROLL MARKER').length - 1;
        }); await quiet();
        const replaced = await doc();
        ok(n === orig.split('scroll marker').length - 1 && replaced === orig.split('scroll marker').join('SCROLL MARKER'), layout + ': Replace All replaces every match and nothing else (' + n + ')');
        await page.evaluate(() => { try { keyboardToText(); } catch (e) { } });
        ok(await undoAll(orig), layout + ': Undo takes Replace All back');
    }

    // Source: Shift+Ctrl+End from the middle, Delete; Undo.
    await page.evaluate((t) => { handleCommand('view_set:layout:scroll'); loadMarkdownContent(t); HistoryManager.resetToCurrent(); handleCommand('view_set:mode:source'); }, TEXT);
    await page.waitForFunction(() => typeof state !== 'undefined' && state.mode === 'source' && typeof sourceEditor !== 'undefined' && !!sourceEditor, { timeout: 8000 });
    await quiet(); await quiet();
    const okSrc = await page.evaluate(() => {
        if (typeof sourceEditor === 'undefined' || !sourceEditor || !sourceEditor.setSelectionRange) return false;
        const pos = sourceEditor.value.split('\n').slice(0, 2999).join('\n').length + 1;
        sourceEditor.focus(); sourceEditor.setSelectionRange(pos, pos); return true;
    });
    if (!okSrc) { console.log('  ..   Source case skipped: no handle on the Source editor'); }
    else {
        await ctrl('End', true); await quiet(); await page.keyboard.press('Delete'); await quiet();
        const s = await page.evaluate(() => getMarkdownContent(false).replace(/\n+$/, ''));
        ok(s === O.slice(0, 2999).join('\n'), 'Source: Shift+Ctrl+End then Delete removes from line 3000 to the end (' + s.split('\n').length + ' lines left)');
        await ctrl('KeyZ'); await quiet();
        ok((await page.evaluate(() => getMarkdownContent(false).replace(/\n+$/, ''))) === TEXT, 'Source: Undo gives it back');
    }
});

// Selections bigger than what is on screen, in a LARGE document, every layout (2026-11-22).
//
// In a long document Preview holds only a window of it; a selection can run far past that
// window. On the 4,582-line large-scroll-mixed.md: Select All then type / Delete / cut and
// paste back; Shift+PageDown over hundreds of lines from the middle, then type over it, or cut
// it and paste it elsewhere; Shift+Ctrl+End from the middle, then Delete. For each: the file
// is what the edit should make (no line lost or doubled), the cursor is still in the page, and
// Undo gives the file back.
for (const [layout, cmd] of Object.entries(LAYOUTS)) group('Selections bigger than the screen' + ', ' + layout, { seconds: 240, width: 1300, host: true }, async ({ page, ok, quiet, doc, ctrl }) => {
    const TEXT = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '');
    const sortedLines = (t) => t.split('\n').filter(l => l.trim()).sort().join('\n');
    // A selection made with Shift+PageDown ends mid-line, so a cut and paste moves part of a line:
    // compare the characters, not whole lines -- every one still there, none doubled.
    const sortedChars = (t) => t.replace(/\s+/g, '').split('').sort().join('');
    const live = () => page.evaluate(() => { const s = getSelection(); if (!s || !s.rangeCount || !s.anchorNode) return 'no selection'; return document.getElementById('editor').contains(s.anchorNode) ? '' : 'caret not in the page'; });
    const undoAll = async (orig) => { for (let i = 0; i < 6 && (await doc()) !== orig; i++) { await ctrl('KeyZ'); await quiet(); } return (await doc()) === orig; };

    const load = async () => { await page.evaluate((t, c) => { setSourceDocExt('md'); handleCommand('view_set:mode:preview'); handleCommand(c); loadMarkdownContent(t); HistoryManager.resetToCurrent(); }, TEXT, cmd); await quiet(); await quiet(); };
    const clickIn = async (marker) => {
        const at = await page.evaluate(async (m) => {
            const bi = DocumentModel.blocks.findIndex(b => String(b.raw).indexOf(m) >= 0);
            goToModelBlock(bi); for (let i = 0; i < 12; i++) { await new Promise(r => setTimeout(r, 250)); if (lineOnPage(bi)) break; }
            // On a slow PC the page is still turning: wait until the line is in view and stays put.
            const spot = () => { const b = document.querySelector('#editor .block[data-model-index="' + bi + '"]'), r = b && b.getBoundingClientRect(); return r && r.left >= 0 && r.left < innerWidth && r.top >= 0 && r.top < innerHeight ? { x: r.left + 4, y: r.top + Math.min(r.height / 2, 10) } : null; };
            let was = null;
            for (let i = 0; i < 40; i++) { const now = spot(); if (now && was && now.x === was.x && now.y === was.y) return now; was = now; await new Promise(r => setTimeout(r, 150)); }
            return null;
        }, marker);
        // A line that is not there is a broken test, not a pass: stop here.
        if (!at) throw new Error(layout + ': could not put the cursor on "' + marker + '"');
        await page.mouse.click(at.x, at.y); await page.keyboard.press('Home'); await quiet();
        if (await live()) throw new Error(layout + ': the click on "' + marker + '" did not put the cursor in the page');
        return true;
    };
    await load();
    const orig = await doc();

    // Select All, type.
    await clickIn('Line 2002 of'); await ctrl('KeyA'); await quiet();
    await page.keyboard.type('Z'); await quiet();
    ok((await doc()) === 'Z', layout + ': Select All then a letter leaves just that letter (' + JSON.stringify((await doc()).slice(0, 40)) + ')');
    ok(!(await live()), layout + ': after typing over everything, the cursor is in the page');
    ok(await undoAll(orig), layout + ': Undo gives the whole file back after typing over everything');

    // Select All, Delete.
    await load(); await clickIn('Line 2002 of'); await ctrl('KeyA'); await quiet();
    await page.keyboard.press('Delete'); await quiet();
    ok((await doc()).trim() === '', layout + ': Select All then Delete empties the document');
    ok(await undoAll(orig), layout + ': Undo gives the whole file back after deleting everything');

    // Select All, cut, paste back.
    await load(); await clickIn('Line 2002 of'); await ctrl('KeyA'); await quiet();
    const cutAll = await page.evaluate(() => tzMenuCopyOrCut(true)); await quiet();
    ok((await doc()).trim() === '', layout + ': Select All then Cut empties the document');
    await page.evaluate((c) => pasteLikeCtrlV(c.html || '', c.text || '', false), cutAll); await quiet(); await quiet();
    const back = await doc();
    ok(back === orig || sortedLines(back) === sortedLines(orig), layout + ': pasting it back gives every line back (' + back.split('\n').length + ' of ' + orig.split('\n').length + ' lines)');

    // Select All, paste: the paste is the document; one Undo gives the file back.
    await load(); await clickIn('Line 2002 of'); await ctrl('KeyA'); await quiet();
    await page.evaluate(() => { const dt = new DataTransfer(); dt.setData('text/plain', 'PASTED one\nPASTED two'); document.getElementById('editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); });
    await quiet(); await quiet();
    const pastedAll = await doc();
    ok(pastedAll.replace(/\n+/g, '\n') === 'PASTED one\nPASTED two', layout + ': Select All then paste leaves just the pasted text (' + JSON.stringify(pastedAll.slice(0, 40)) + ')');
    ok(!(await live()), layout + ': after pasting over everything, the cursor is in the page');
    await ctrl('KeyZ'); await quiet();
    ok((await doc()) === orig, layout + ': one Undo gives the whole file back after pasting over everything');

    // Shift+PageDown x3 from the middle, type over it.
    await load(); await clickIn('Line 2002 of');
    await page.keyboard.down('Shift'); for (let i = 0; i < 3; i++) { await page.keyboard.press('PageDown'); await quiet(); } await page.keyboard.up('Shift');
    const selLines = await page.evaluate(() => String(getSelection().toString()).split('\n').length);
    await page.keyboard.type('Z'); await quiet();
    const typed = await doc();
    const T = typed.split('\n'), O = orig.split('\n');
    ok(typed.split('Z').length - 1 >= 1 && T.length < O.length && O.slice(0, O.findIndex(l => l.indexOf('Line 2002 of') >= 0)).join('\n') === T.slice(0, O.findIndex(l => l.indexOf('Line 2002 of') >= 0)).join('\n'),
        layout + ': typing over a selection of ~' + selLines + ' lines replaces just those (' + O.length + ' -> ' + T.length + ' lines), nothing above it changes');
    ok(!(await live()), layout + ': after typing over hundreds of lines, the cursor is in the page');
    ok(await undoAll(orig), layout + ': Undo gives the file back after typing over hundreds of lines');

    // Shift+PageDown x3, cut, paste further down: every line still there, once.
    await load(); await clickIn('Line 2002 of');
    await page.keyboard.down('Shift'); for (let i = 0; i < 3; i++) { await page.keyboard.press('PageDown'); await quiet(); } await page.keyboard.up('Shift');
    const cut = await page.evaluate(() => tzMenuCopyOrCut(true)); await quiet();
    const afterCut = await doc();
    ok(afterCut.split('\n').length < orig.split('\n').length && !(await live()), layout + ': Cut of hundreds of lines removes them and the cursor stays (' + orig.split('\n').length + ' -> ' + afterCut.split('\n').length + ')');
    await clickIn('Line 4000 of'); await quiet();
    await page.evaluate((c) => pasteLikeCtrlV(c.html || '', c.text || '', false), cut); await quiet(); await quiet();
    const moved = await doc();
    ok(sortedChars(moved) === sortedChars(orig), layout + ': pasted at line 4000, every character of the file is there exactly once (' + moved.split('\n').length + ' lines)');
    ok(await undoAll(orig), layout + ': Undo of cut and paste gives the file back');

    // Shift+Ctrl+Home from the middle, Delete: everything before the caret goes.
    await load(); await clickIn('Line 3000 of');
    await ctrl('Home', true); await quiet();
    await page.keyboard.press('Delete'); await quiet();
    const headCut = await doc();
    ok(headCut.startsWith('Line 3000 of') && headCut.split('\n').length === O.length - O.findIndex(l => l.indexOf('Line 3000 of') >= 0),
        layout + ': Shift+Ctrl+Home then Delete removes everything before the caret (' + headCut.split('\n').length + ' lines left, starts ' + JSON.stringify(headCut.slice(0, 20)) + ')');
    ok(await undoAll(orig), layout + ': Undo gives the file back after deleting to the start');

    // Shift+Ctrl+End from the middle, type: the rest of the file becomes the letter.
    await load(); await clickIn('Line 3000 of');
    await ctrl('End', true); await quiet();
    await page.keyboard.type('Z'); await quiet();
    const tailTyped = await doc();
    const cut3 = O.findIndex(l => l.indexOf('Line 3000 of') >= 0);
    ok(tailTyped.split('\n').length === cut3 + 1 && tailTyped.split('\n')[cut3] === 'Z' && tailTyped.split('\n').slice(0, cut3).join('\n') === O.slice(0, cut3).join('\n'),
        layout + ': Shift+Ctrl+End then a letter replaces the rest of the file with it');
    ok(await undoAll(orig), layout + ': Undo gives the file back after typing over the rest');

    // Shift+Ctrl+End from the middle, Delete.
    await load(); await clickIn('Line 3000 of');
    await ctrl('End', true); await quiet();
    await page.keyboard.press('Delete'); await quiet();
    const trunc = await doc();
    const cutAt = O.findIndex(l => l.indexOf('Line 3000 of') >= 0);
    ok(trunc.split('\n').length <= cutAt + 1 && trunc.split('\n').slice(0, cutAt).join('\n') === O.slice(0, cutAt).join('\n'), layout + ': Shift+Ctrl+End then Delete removes from the caret to the end, nothing before it (' + trunc.split('\n').length + ' lines left)');
    ok(!(await live()), layout + ': after deleting to the end, the cursor is in the page');
    ok(await undoAll(orig), layout + ': Undo gives the file back after deleting to the end');

    // The same selection, then the view moves on so that neither end is drawn: Ctrl+X still takes all of it.
    await load(); await clickIn('Line 3000 of');
    await ctrl('End', true); await quiet();
    if (layout === 'two pages') await page.evaluate(() => mountPageChunk(PageChunks.chunkOfBlock(3000)));
    else { await page.mouse.move(600, 400); for (let i = 0; i < 25; i++) { await page.mouse.wheel({ deltaY: -500 }); await quiet(); } }
    await quiet();
    await ctrl('KeyX'); await quiet();
    ok((await doc()).split('\n').length <= cutAt + 1, layout + ': Ctrl+X takes a selection that has left the page (' + (await doc()).split('\n').length + ' lines left)');
    ok(await undoAll(orig), layout + ': Undo gives the file back after that cut');
});

// The day's editing fixes, held in the middle of a LARGE document, in every layout (2026-11-22).
//
// Each case below was first tested on a ten-line document. A long document is the default for
// editing (TypoZen/CLAUDE.md): Preview holds only a window of it and rebuilds that window as
// lines come and go. So every case runs again with 1,500 lines of real-looking text above and
// below it, the caret in the middle of the file, in scrolling 1-column and two-page
// Preview (and Source where the case is Source's): the file must come out as the case says,
// the caret must still be in a line in the page, and the next letter typed must land once.
group('Edits in lists, quotes and code', { seconds: 200, width: 1300, host: true }, async ({ page, ok, quiet }) => {
    const filler = (tag, n) => Array.from({ length: n }, (_, i) => (i % 4 === 3 ? '' : tag + ' line ' + i + ' of ordinary prose, long enough to wrap now and then when the page is narrow.')).join('\n');
    const ABOVE = filler('Above', 1500), BELOW = filler('Below', 1500);
    const B = '```';
    const PIC = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    // name, fragment, which fragment line to click (0-based), keys, expected fragment after, Source?
    const CASES = [
        ['type after trailing spaces', 'Start\nfix.  \nEnd', 1, ['End', 'type:Q'], 'Start\nfix.  Q\nEnd'],
        ['Delete on an empty line before text', 'Start\n\nNext line\nEnd', 1, ['Delete'], 'Start\nNext line\nEnd'],
        ['Delete on an empty line before a table', 'Start\n\n| a | b |\n|---|---|\n| 1 | 2 |\nEnd', 1, ['Delete', 'type:Z'], 'Start\n| Za | b |\n|---|---|\n| 1 | 2 |\nEnd'],
        ['Delete on an empty line before a rule', 'Start\n\n---\nEnd', 1, ['Delete', 'type:Z'], 'Start\n---\nZEnd'],
        ['Delete on an empty line before a picture', 'Start\n\n![p](' + PIC + ')\nEnd', 1, ['Delete', 'type:Z'], 'Start\nZ![p](' + PIC + ')\nEnd'],
        ['Backspace on an empty line', 'Start\n\nNext line\nEnd', 1, ['Backspace'], 'Start\nNext line\nEnd'],
        ['Backspace at the start of a line joins it up', 'Start\nOne\nTwo\nEnd', 2, ['Home', 'Backspace'], 'Start\nOneTwo\nEnd'],
        ['Delete at the end of a line joins the next', 'Start\nOne\nTwo\nEnd', 1, ['End', 'Delete'], 'Start\nOneTwo\nEnd'],
        ['Down onto a rule steps over it', 'Start\n---\nEnd', 0, ['End', 'ArrowDown', 'type:Z'], 'Start\n---\nZEnd'],
        ['Up onto a rule steps over it', 'Start\n---\nEnd', 2, ['Home', 'ArrowUp', 'type:Z'], 'StartZ\n---\nEnd'],
        // The agreed rule (edit-lines-browser): the ones below close the gap.
        ['numbered list renumbers when an item stops', 'Start\n1. one\n2. two\n3. three\nEnd', 2, ['Home', 'Backspace'], 'Start\n1. one\ntwo\n2. three\nEnd'],
        ['typing in an indented code block', 'Start\n- step\n  ' + B + 'js\n  let a = 1;\n  ' + B + '\nEnd', 3, ['End', 'type:Z'], 'Start\n- step\n  ' + B + 'js\n  let a = 1;Z\n  ' + B + '\nEnd'],
        ['Source: Backspace removes an empty list marker', 'Start\n- \nEnd', 1, ['src:End', 'Backspace'], 'Start\n\nEnd', true],
        ['Source: Enter on a task starts an unchecked task', 'Start\n- [x] done\nEnd', 1, ['src:End', 'Enter', 'type:Z'], 'Start\n- [x] done\n- [ ] Z\nEnd', true],
    ];
    const firstLine = ABOVE.split('\n').length;     // the fragment's first line number in the file
    for (const [name, frag, clickLine, keys, want, source] of CASES) {
        for (const layout of (source ? ['Source'] : Object.keys(LAYOUTS))) {
            const tag = name + ' (' + layout + ')';
            const docText = ABOVE + '\n' + frag + '\n' + BELOW;
            const target = firstLine + clickLine;
            if (source) {
                await page.evaluate((t) => { setSourceDocExt('md'); handleCommand('view_set:mode:source'); loadMarkdownContent(t); HistoryManager.resetToCurrent(); }, docText);
                await quiet(); await quiet();
                // Once Source has the text: the caret on that line.
                await page.evaluate((line) => {
                    const off = sourceEditor.value.split('\n').slice(0, line).reduce((s, l) => s + l.length + 1, 0);
                    sourceEditor.focus(); sourceEditor.setSelectionRange(off, off);
                }, target);
                await quiet();
            } else {
                await page.evaluate((t, c) => { setSourceDocExt('md'); handleCommand('view_set:mode:preview'); handleCommand(c); loadMarkdownContent(t); HistoryManager.resetToCurrent(); }, docText, LAYOUTS[layout]);
                await quiet(); await quiet();
                // The block holding that line of the file.
                const [bi, n] = await page.evaluate((line) => {
                    let bi = -1, n = 0;
                    for (let i = 0; i < DocumentModel.blocks.length; i++) { const c = String(DocumentModel.blocks[i].raw).split('\n').length; if (line < n + c) { bi = i; break; } n += c; }
                    return [bi, n];
                }, target);
                const pt = await goToLine(page, bi);
                const inCode = pt && await page.evaluate((bi, within) => {
                    const b = editor.querySelector('.block[data-model-index="' + bi + '"]');
                    // Inside a code block: the line within it.
                    const code = b.querySelector('pre code');
                    if (code) {
                        const t = code.firstChild; const ls = t.nodeValue.split('\n');
                        let off = 0; for (let k = 0; k < within; k++) off += ls[k].length + 1;
                        const rg = document.createRange(); rg.setStart(t, off); rg.collapse(true);
                        const s = getSelection(); s.removeAllRanges(); s.addRange(rg); editor.focus();
                    }
                    return !!code;
                }, bi, target - n - 1);
                if (!pt) { ok(false, tag + ': the line was not on screen'); continue; }
                if (!inCode) { await page.mouse.click(pt.x, pt.y); await quiet(); }
            }
            for (const k of keys) {
                if (k.startsWith('type:')) await page.keyboard.type(k.slice(5));
                else if (k.startsWith('src:')) await page.keyboard.press(k.slice(4));
                else await page.keyboard.press(k);
                await quiet();
            }
            const got = await page.evaluate(() => (state.mode === 'source' ? sourceEditor.value : getMarkdownContent(false)));
            const wantDoc = ABOVE + '\n' + want + '\n' + BELOW;
            if (got.replace(/\n+$/, '') !== wantDoc.replace(/\n+$/, '')) {
                const G = got.split('\n'), W = wantDoc.split('\n'); let p = 0; while (p < G.length && G[p] === W[p]) p++;
                ok(false, tag + ': the file is wrong at line ' + p + ' -- got ' + JSON.stringify(G.slice(p, p + 2)) + ', want ' + JSON.stringify(W.slice(p, p + 2)));
                continue;
            }
            const lost = await page.evaluate(() => {
                if (state.mode === 'source') return '';
                const s = getSelection();
                if (!s || !s.rangeCount || !s.anchorNode) return 'no selection';
                if (!document.getElementById('editor').contains(s.anchorNode)) return 'caret not in the page';
                return '';
            });
            ok(!lost, tag + ': after the keys, ' + lost);
            if (lost) continue;
            await page.keyboard.type('Qy'); await quiet();
            const typed = await page.evaluate(() => (state.mode === 'source' ? sourceEditor.value : getMarkdownContent(false)));
            const where = typed.split('\n').findIndex(l => l.indexOf('Qy') >= 0);
            ok((typed.split('Qy').length - 1) === 1 && where >= firstLine - 1 && where <= firstLine + want.split('\n').length + 1,
                tag + ': the next letters typed land once, by the edit (line ' + where + ', fragment at ' + firstLine + ')');
        }
    }
    // Replace All over the whole long file, every layout: a word to a token and back gives the
    // file back, as does Undo of the first replace; nothing outside the matches changes.
    const big = ABOVE + '\nStart\nThe word ordinary, and ordinary again.\nEnd\n' + BELOW;
    for (const layout of Object.keys(LAYOUTS)) {
        const r = await page.evaluate(async (t, c) => {
            const wait = (ms) => new Promise(res => setTimeout(res, ms));
            setSourceDocExt('md'); handleCommand('view_set:mode:preview'); handleCommand(c); loadMarkdownContent(t); HistoryManager.resetToCurrent();
            await wait(200);
            const orig = getMarkdownContent(false);
            openFindBar('', true);
            const mc = document.getElementById('findMatchCase'); if (mc) mc.checked = true;
            const fi = document.getElementById('findInput'), ri = document.getElementById('replaceInput');
            fi.value = 'ordinary'; ri.value = 'QzTok'; replaceAllMatches(); await wait(60);
            const mid = getMarkdownContent(false);
            const wantMid = orig.split('ordinary').join('QzTok');
            fi.value = 'QzTok'; ri.value = 'ordinary'; replaceAllMatches(); await wait(60);
            const back = getMarkdownContent(false);
            handleCommand('undo'); await wait(60); handleCommand('undo'); await wait(60);
            const undone = getMarkdownContent(false);
            if (typeof closeFindBar === 'function') closeFindBar();
            return { mid: mid === wantMid, back: back === orig, undo: undone === orig, n: orig.split('ordinary').length - 1 };
        }, big, LAYOUTS[layout]);
        ok(r.mid && r.back && r.undo, 'Replace All over the long file (' + layout + ', ' + r.n + ' matches): replaced exactly ' + r.mid + ', back ' + r.back + ', undo ' + r.undo);
    }
});

// Formatting over a selection of hundreds of lines in a LARGE document, every layout
// (2026-11-22). From the Format menu (fmt:<type>, as the host sends it): Heading 2, Quote,
// bullet list, numbered list, checklist, Italic, inline code, strikethrough, Paragraph, over Shift+PageDown x3 from the middle of the
// 4,582-line large-scroll-mixed.md. The lines above and below the selection must not change, the
// text inside it must be the same text (only marks added or taken away), and one Undo must give
// the file back.
for (const [layout, cmd] of Object.entries(LAYOUTS)) group('Formats over many lines' + ', ' + layout, { seconds: 240, width: 1300, host: true }, async ({ page, ok, quiet, doc, ctrl }) => {
    const TEXT = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '');
    const FORMATS = ['h2', 'quote', 'list', 'ol', 'checklist', 'italic', 'code', 'strike', 'para'];
    // The words of a stretch of Markdown, without any of its marks.
    const words = (t) => t.replace(/^\s*(#{1,6} |> ?|[-*+] |\d+[.)] |\[[ xX]\] )+/gm, '').replace(/[*_`~#>|\\]/g, '').replace(/\s+/g, '');
    // A page of selection is still settling: the next Shift+PageDown would be ignored.
    const pageDone = () => page.waitForFunction(() => !_pageSelectBusy, { timeout: 5000 });
    const O = TEXT.split('\n');

    const selectBig = async () => {
        await page.evaluate((t, c) => { setSourceDocExt('md'); handleCommand('view_set:mode:preview'); handleCommand(c); loadMarkdownContent(t); HistoryManager.resetToCurrent(); }, TEXT, cmd);
        await quiet(); await quiet();
        const at = await page.evaluate(async () => {
            const bi = DocumentModel.blocks.findIndex(b => String(b.raw).indexOf('Line 2002 of') >= 0);
            goToModelBlock(bi); for (let i = 0; i < 12; i++) { await new Promise(r => setTimeout(r, 250)); if (lineOnPage(bi)) break; }
            const b = document.querySelector('#editor .block[data-model-index="' + bi + '"]'); if (!b) return null;
            const r = b.getBoundingClientRect(); return { x: r.left + 4, y: r.top + Math.min(r.height / 2, 10) };
        });
        if (!at) throw new Error(layout + ': could not put the cursor on Line 2002');
        await page.mouse.click(at.x, at.y); await page.keyboard.press('Home'); await quiet();
        await page.keyboard.down('Shift'); for (let i = 0; i < 3; i++) { await page.keyboard.press('PageDown'); await quiet(); await pageDone(); } await page.keyboard.up('Shift');
    };
    // Where the selection ends, from typing over it (large-edit-browser checks that).
    await selectBig(); await page.keyboard.type('Z'); await quiet();
    // A selection that ends inside a code block leaves its opening fence above the Z.
    const R = (await doc()).split('\n'), zAt = R.findIndex(l => l.indexOf('Z') >= 0), top = R.findIndex((l, i) => l !== O[i]), tailN = R.length - zAt - 1;
    const zLine = R[zAt];
    for (const f of FORMATS) {
        await selectBig();
        await page.evaluate((type) => { applyFormatting(type); }, f); await quiet(); await quiet();
        const t = await doc(); const T = t.split('\n');
        const above = T.slice(0, top).join('\n') === O.slice(0, top).join('\n');
        const below = T.slice(T.length - tailN).join('\n') === O.slice(O.length - tailN).join('\n');
        const inT = T.slice(top, T.length - tailN).join('\n'), inO = O.slice(top, O.length - tailN).join('\n');
        ok(t !== TEXT, layout + ', ' + f + ' over hundreds of lines changes something');
        ok(above && below, layout + ', ' + f + ': nothing above or below the selection changes' + (above ? '' : ' (above changed)') + (below ? '' : ' (below changed)'));
        ok(words(inT) === words(inO), layout + ', ' + f + ': inside the selection, the same text (' + O.length + ' -> ' + T.length + ' lines; ' + words(inO).length + ' vs ' + words(inT).length + ' characters)');
        await ctrl('KeyZ'); await quiet();
        ok((await doc()) === TEXT, layout + ', ' + f + ': one Undo gives the file back');
    }
});

// Source mode on a LARGE document (2026-11-22). The same attack Preview had: on the 4,582-line
// large-scroll-mixed.md, keys pressed for real -- Select All then type / paste; Shift+Ctrl+End /
// Home then Delete; Ctrl+End, Enter, type; Ctrl+Home, type; Shift+PageDown x3 then type,
// Backspace, paste; PageDown x25 and Down x400 then type; Bold and Heading 2 over hundreds of
// lines; six edits all over the file, undone and redone; and an edit carried across a switch to
// Preview and back. Each: the file is what the edit should make, and Undo gives it back.
group('Source', { seconds: 180, width: 1300, host: true }, async ({ page, ok, quiet, doc, ctrl }) => {
    const TEXT = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '');
    const O = TEXT.split('\n');
    const posOfLine = (n) => O.slice(0, n - 1).join('\n').length + (n > 1 ? 1 : 0);   // 1-based line -> offset
    const undoAll = async (n = 8) => { for (let i = 0; i < n && (await doc()) !== TEXT; i++) { await ctrl('KeyZ'); await quiet(); } return (await doc()) === TEXT; };
    const paste = (s) => page.evaluate((s) => { const dt = new DataTransfer(); dt.setData('text/plain', s); (document.activeElement || document.body).dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }, s);
    const load = async () => {
        await page.evaluate((t) => { setSourceDocExt('md'); handleCommand('view_set:mode:preview'); handleCommand('view_set:layout:scroll'); loadMarkdownContent(t); HistoryManager.resetToCurrent(); handleCommand('view_set:mode:source'); }, TEXT);
        await page.waitForFunction(() => state.mode === 'source' && sourceEditor && sourceEditor.value.length > 1000, { timeout: 8000 });
        await quiet(); await quiet();
    };
    const caretAtLine = async (n, atEnd) => {
        const p = posOfLine(n) + (atEnd ? O[n - 1].length : 0);
        await page.evaluate((p) => { sourceEditor.focus(); sourceEditor.setSelectionRange(p, p); }, p); await quiet();
    };
    const L3000 = O.findIndex(l => l.indexOf('Line 3000 of') === 0) + 1;
    const L2002 = O.findIndex(l => l.indexOf('Line 2002 of') === 0) + 1;

    // Select All, type / paste.
    await load(); await caretAtLine(L3000); await ctrl('KeyA'); await quiet(); await page.keyboard.type('Z'); await quiet();
    ok((await doc()) === 'Z', 'Select All then a letter leaves just the letter');
    ok(await undoAll(), 'Undo gives the file back');
    await load(); await caretAtLine(L3000); await ctrl('KeyA'); await quiet(); await paste('PASTED one\nPASTED two'); await quiet();
    ok((await doc()) === 'PASTED one\nPASTED two', 'Select All then paste leaves just the paste (' + JSON.stringify((await doc()).slice(0, 30)) + ')');
    ok(await undoAll(), 'Undo gives the file back after pasting over everything');

    // Shift+Ctrl+End / Home, Delete.
    await load(); await caretAtLine(L3000); await ctrl('End', true); await quiet(); await page.keyboard.press('Delete'); await quiet();
    ok((await doc()) === O.slice(0, L3000 - 1).join('\n'), 'Shift+Ctrl+End then Delete removes from line 3000 to the end (' + (await doc()).split('\n').length + ' lines left)');
    ok(await undoAll(), 'Undo gives it back');
    await load(); await caretAtLine(L3000); await ctrl('Home', true); await quiet(); await page.keyboard.press('Delete'); await quiet();
    ok((await doc()) === O.slice(L3000 - 1).join('\n'), 'Shift+Ctrl+Home then Delete removes everything before line 3000');
    ok(await undoAll(), 'Undo gives it back');

    // Ctrl+End, Enter, type; Ctrl+Home, type.
    await load(); await caretAtLine(L3000); await ctrl('End'); await quiet(); await page.keyboard.press('Enter'); await page.keyboard.type('Z'); await quiet();
    ok((await doc()) === TEXT + '\nZ', 'Ctrl+End, Enter, a letter: a new last line');
    await load(); await caretAtLine(L3000); await ctrl('Home'); await quiet(); await page.keyboard.type('Z'); await quiet();
    ok((await doc()) === 'Z' + TEXT, 'Ctrl+Home then a letter: at the very start');

    // Shift+PageDown x3 from line 2002, then type / Backspace / paste.
    // Where PageDown stops depends on the scroll, so the selection is measured on every run.
    let sel = null;
    const selectBig = async () => { await load(); await caretAtLine(L2002); await page.keyboard.down('Shift'); for (let i = 0; i < 3; i++) { await page.keyboard.press('PageDown'); await quiet(); } await page.keyboard.up('Shift'); await quiet(); sel = await page.evaluate(() => ({ a: sourceEditor.selectionStart, b: sourceEditor.selectionEnd })); };
    const want = (rep) => TEXT.slice(0, sel.a) + rep + TEXT.slice(sel.b);
    await selectBig();
    ok(sel.b - sel.a > 500, 'Shift+PageDown x3 selects a long stretch (' + (sel.b - sel.a) + ' characters)');
    await page.keyboard.type('Z'); await quiet();
    ok((await doc()) === want('Z'), 'typing over it replaces exactly the selection');
    ok(await undoAll(), 'Undo gives it back');
    await selectBig(); await page.keyboard.press('Backspace'); await quiet();
    ok((await doc()) === want(''), 'Backspace over it removes exactly the selection');
    ok(await undoAll(), 'Undo gives it back');
    await selectBig(); await paste('PASTED one\nPASTED two'); await quiet();
    ok((await doc()) === want('PASTED one\nPASTED two'), 'paste over it replaces exactly the selection');
    ok(await undoAll(), 'Undo gives it back');

    // PageDown x25, Down x400, then type: the letter lands at the caret.
    for (const [name, key, n] of [['PageDown x25', 'PageDown', 25], ['Down x400', 'ArrowDown', 400]]) {
        await load(); await caretAtLine(L2002);
        for (let i = 0; i < n; i++) { await page.keyboard.press(key); if (i % 25 === 24) await quiet(); }
        await quiet();
        const p = await page.evaluate(() => sourceEditor.selectionStart);
        await page.keyboard.type('Q'); await quiet();
        ok(p > posOfLineEval(L2002) && (await doc()) === TEXT.slice(0, p) + 'Q' + TEXT.slice(p), name + ' then a letter: it lands at the caret (offset ' + p + ')');
    }
    function posOfLineEval(n) { return posOfLine(n); }

    // Bold and Heading 2 over hundreds of lines (as the Format menu sends them).
    for (const f of ['bold', 'h2']) {
        await selectBig();
        await page.evaluate((type) => { applyFormatting(type); }, f); await quiet(); await quiet();
        const t = await doc();
        // A line made a heading loses its trailing spaces (they mean nothing at a heading's end).
        // A heading takes the place of a list marker, as a block format does.
        const strip = (s) => s.replace(/^(#{1,6} |> ?|[-*+] |\d+[.)] )+/gm, '').replace(/\*\*/g, '').replace(/[ \t]+$/gm, '');
        const A = strip(TEXT).split('\n'), B = strip(t).split('\n'); const bad = A.findIndex((l, i) => l !== B[i]);
        ok(t !== TEXT && t.slice(0, sel.a) === TEXT.slice(0, sel.a) && bad < 0 && A.length === B.length, f + ' over hundreds of lines: only marks change, nothing before it' + (bad >= 0 ? ' (line ' + (bad + 1) + ': ' + JSON.stringify(TEXT.split('\n')[bad]) + ' -> ' + JSON.stringify(t.split('\n')[bad]) + ')' : ''));
        ok(await undoAll(2), f + ': one or two Undo give the file back');
    }

    // Six edits all over the file, undone and redone.
    await load();
    const lines = [12, 700, L2002, 2600, 3400, 4300].map(n => O.findIndex((l, i) => i >= n - 1 && /^Line \d+ of/.test(l)) + 1);
    for (const n of lines) { await caretAtLine(n, true); await page.keyboard.type(' X'); await quiet(); }
    const edited = await doc();
    ok(edited.split(' X').length - 1 === 6, 'six edits all over the file all land');
    ok(await undoAll(40), 'Undo takes all six back');
    for (let i = 0; i < 40 && (await doc()) !== edited; i++) { await ctrl('KeyY'); await quiet(); }
    ok((await doc()) === edited, 'Redo puts all six back');

    // An edit in Source at line 4000, then Preview; an edit in Preview, then Source.
    await load(); const L4000 = O.findIndex(l => l.indexOf('Line 4000 of') === 0) + 1;
    await caretAtLine(L4000, true); await page.keyboard.type(' SRC'); await quiet();
    await page.evaluate(() => handleCommand('view_set:mode:preview')); await quiet(); await quiet();
    const inPreview = await page.evaluate(() => getMarkdownContent(false).replace(/\n+$/, ''));
    ok(inPreview.split('\n')[L4000 - 1] === O[L4000 - 1] + ' SRC' && inPreview.split('\n').length === O.length, 'a Source edit at line 4000 is there in Preview, nothing else changed');
    await page.evaluate(() => handleCommand('view_set:mode:source')); await quiet(); await quiet();
    ok((await page.evaluate(() => sourceEditor.value.replace(/\n+$/, ''))) === inPreview, 'and back in Source, the same text');
});

await finish();
