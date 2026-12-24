/**
 * An edit changes what was edited and nothing else in the line.
 *
 * Every edit re-saves its line from what is on screen, so anything the screen did not hold was
 * lost: found 2026-10-30 by running each line of the real Markdown on this machine through the
 * serializer, and by pressing each key at each kind of block. All of these were in 0.19.1.
 * Enter carried the rest of a line down as plain text, deleting images and link addresses;
 * Enter in a code block or table destroyed it; Backspace beside one flattened it; a line
 * starting "0.48s" was a list item and saved as "1. 48s"; a titled image was lost on save.
 *
 *   node tests/edit-keeps-source-browser.mjs
 */
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';
import { padPage } from './large-pad.mjs';
import { settled } from './settle.mjs';

const appDir = process.env.TZ_APP_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0, failed = 0;
function same(got, want, msg) {
    if (got === want) { passed++; console.log('  OK   ' + msg); }
    else { failed++; console.error('  FAIL ' + msg + '\n         got  ' + JSON.stringify(got) + '\n         want ' + JSON.stringify(want)); }
}

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 15000 });
try {
    try { await browser.defaultBrowserContext().overridePermissions('file://', ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']); } catch (e) { }
    const page = await browser.newPage();
    await padPage(page);   // cases in the middle of a long file (large-pad.mjs)
    await page.setViewport({ width: 1100, height: 900 });
    page.on('pageerror', e => { failed++; console.error('  FAIL page threw: ' + e.message); });
    await page.evaluateOnNewDocument(() => {
        window.__L = [];
        window.chrome = { webview: { postMessage: () => {}, addEventListener: (t, fn) => { if (t === 'message') window.__L.push(fn); }, removeEventListener() {} } };
    });
    await page.goto('file:///' + path.join(appDir, 'TypoZen_Template.html').replace(/\\/g, '/'), { waitUntil: 'load' });
    await page.waitForFunction(() => typeof handleCommand === 'function' && window.__L.length > 0, { timeout: 15000 });

    // EDIT_LAYOUT=scroll2 or pages runs the same edits in 2-Col or two-page Preview.
    const layout = { scroll2: ['view_set:columns:2', 'view_set:scroll:scroll'], pages: ['view_set:columns:2', 'view_set:scroll:pagination'] }[process.env.EDIT_LAYOUT] || [];
    const load = async (d) => {
        await page.evaluate((d, cmds) => {
            localStorage.clear();
            handleCommand('view_set:mode:preview');
            cmds.forEach(c => handleCommand(c));
            loadMarkdownContent(d);
        }, d, layout);
        await settled(page);
    };
    const md = () => page.evaluate(() => getMarkdownContent(false));
    async function clickAt(word, atEnd) {
        const pt = await page.evaluate((w, e) => {
            const tw = document.createTreeWalker(document.getElementById('editor'), NodeFilter.SHOW_TEXT);
            let t; while ((t = tw.nextNode()) && t.nodeValue.indexOf(w) < 0) {}
            const at = t.nodeValue.indexOf(w) + (e ? w.length : 0);
            const r = document.createRange(); r.setStart(t, at); r.setEnd(t, at);
            const b = r.getBoundingClientRect(); return { x: b.left + (e ? 0 : 1), y: b.top + b.height / 2 };
        }, word, atEnd);
        await page.mouse.click(pt.x, pt.y);
        await settled(page);
    }
    async function keys(list) {
        for (const k of list) {
            if (k === 'UNDO') { await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control'); }
            else if (k === 'SELECTLEFT') { await page.keyboard.down('Shift'); await page.keyboard.press('ArrowLeft'); await page.keyboard.up('Shift'); }
            else if (k === 'SELECTRIGHT') { await page.keyboard.down('Shift'); await page.keyboard.press('ArrowRight'); await page.keyboard.up('Shift'); }
            else if (k.startsWith('PASTE ')) { await page.evaluate(x => navigator.clipboard.writeText(x), k.slice(6)); await page.keyboard.down('Control'); await page.keyboard.press('v'); await page.keyboard.up('Control'); }
            else if (k.length > 1) await page.keyboard.press(k);
            else await page.keyboard.type(k);
            await settled(page);
        }
    }
    async function edit(doc, word, atEnd, list, want, msg) {
        await load(doc);
        await clickAt(word, atEnd);
        await keys(list);
        same(await md(), want, msg);
    }

    console.log('=== Enter carries the rest of the line down whole ===');
    await edit('alpha **bold** *it* `co` ~~st~~ omega', 'alpha', true, ['Enter'], 'alpha\n **bold** *it* `co` ~~st~~ omega', 'marks after the caret');
    await edit('alpha [text](https://e.com/p) omega', 'alpha', true, ['Enter'], 'alpha\n [text](https://e.com/p) omega', 'a link keeps its address');
    await edit('alpha ![pic](a.png) omega', 'alpha', true, ['Enter'], 'alpha\n ![pic](a.png) omega', 'an image is not deleted');
    await edit('alpha plain omega', 'alpha', true, ['Enter'], 'alpha\n plain omega', 'plain text and its leading space, as before');
    await edit('x **alpha bold** y', 'alpha', true, ['Enter'], 'x **alpha**\n **bold** y', 'a split bold word keeps the space after the caret');

    console.log('\n=== Enter at the start of a line moves the line, marker and all ===');
    await edit('Top.\n\n# Head one', 'Head', false, ['Enter'], 'Top.\n\n\n# Head one', 'heading');
    await edit('Top.\n\n> Quote', 'Quote', false, ['Enter'], 'Top.\n\n\n> Quote', 'quote');
    await edit('Top.\n\n- Item', 'Item', false, ['Enter'], 'Top.\n\n- \n- Item', 'bullet');
    await edit('Top.\n\n- [x] Item', 'Item', false, ['Enter', 'Y'], 'Top.\n\n- [ ] \n- [x] YItem', 'task item, and the next letter typed lands in it');

    console.log('\n=== code blocks ===');
    const CODE = 'A\n\n```js\nline1\nline2\n```\n\nZ';
    await edit(CODE, 'line1', true, ['Enter', 'Y'], 'A\n\n```js\nline1\nY\nline2\n```\n\nZ', 'Enter is a new line of code');
    await edit(CODE, 'line2', true, ['Enter', 'Enter', 'Y'], 'A\n\n```js\nline1\nline2\n```\nY\n\nZ', 'Enter on an empty last line leaves the block');
    await edit(CODE, 'line1', true, ['Enter', 'UNDO'], CODE, 'Undo takes the new line back');
    await edit('A\n\n````c++\n```\ninner\n```\n````\n\nZ', 'inner', true, ['x'], 'A\n\n````c++\n```\ninnerx\n```\n````\n\nZ', 'typing keeps the fence and tag as written');
    await edit('A\n\n```\nx\n```\n\nZ', 'Z', false, ['Backspace', 'Backspace'], 'A\n\n```\nx\n```\nZ', 'Backspace takes the blank line, then stops at the block');
    await edit('A\n\n```\nx\n```', 'A', true, ['Delete', 'Delete'], 'A\n```\nx\n```', 'Delete takes the blank line, then stops at the block');

    console.log('\n=== tables ===');
    const TABLE = 'A\n\n| h1 | h2 |\n|---|---|\n| c1 | c2 |\n\nZ';
    // Enter goes to the next row and never splits the table (Ed, 2026-12-09; it did nothing before).
    await edit(TABLE, 'c1', true, ['Enter'], 'A\n\n| h1 | h2 |\n|---|---|\n| c1 | c2 |\n|  |  |\n\nZ', 'Enter in the last row adds a row, the table whole');
    await edit(TABLE, 'h1', true, ['Enter'], TABLE, 'Enter in a row above another moves down and changes nothing');
    await edit('A\n\n| h |\n|---|\n| a \\| b |\n\nZ', 'a', true, ['x'], 'A\n\n| h |\n|---|\n| ax \\| b |\n\nZ', 'an escaped pipe stays in its cell');
    await load('A\n\n| h |\n|---|\n| a \\| b |');
    same(await page.evaluate(() => document.querySelectorAll('#editor td').length), 1, 'and is not a second column');

    console.log('\n=== numbers, titles, refused links, markers ===');
    await edit('Top.\n\n0.48s of spread', 'spread', true, ['x'], 'Top.\n\n0.48s of spreadx', 'a line starting with a decimal is not a list');
    await edit('Top.\n\n3.14 is pi', 'pi', true, ['x'], 'Top.\n\n3.14 is pix', 'nor is 3.14');
    await edit('Top.\n\n1.hello', 'hello', true, ['x'], 'Top.\n\n1.hellox', '"1.hello" still is, as written');
    await edit('Top.\n\n0. zero', 'zero', true, ['x'], 'Top.\n\n0. zerox', 'a list from 0 keeps its number');
    await edit('Top.\n\n   * item', 'item', true, ['x'], 'Top.\n\n   * itemx', 'a bullet keeps its marker and indent');
    await edit('alpha [t](https://e.com "T") omega', 'alpha', true, ['Q'], 'alphaQ [t](https://e.com "T") omega', 'a titled link survives an edit');
    await edit('alpha ![p](a.png "T") omega', 'alpha', true, ['Q'], 'alphaQ ![p](a.png "T") omega', 'a titled image survives an edit');
    await edit('alpha [t](javascript:x) omega', 'alpha', true, ['Q'], 'alphaQ [t](javascript:x) omega', 'a refused link is kept, not deleted');
    await edit('alpha ![p](a.png) omega', 'alpha', true, ['Q'], 'alphaQ ![p](a.png) omega', 'the space before an image survives typing');
    const refused = 'x [t](javascript:alert(1)) ![p](a.png "T") y';
    await load(refused);
    same(await md(), refused, 'a titled image and a refused link load unchanged');
    same(await page.evaluate(() => document.querySelector('#editor a').hasAttribute('href')), false, 'and a refused link is not clickable');
    // What is shown, which a save check cannot see.
    await load('0.48s of spread\n\n3.14 is pi\n\nalpha [t](https://e.com "T") omega\n\n![p](a.png "T")');
    same(await page.evaluate(() => document.querySelectorAll('#editor ol').length), 0, 'a decimal is not shown as a numbered item');
    same(await page.evaluate(() => (document.querySelector('#editor a') || {}).href), 'https://e.com/', 'a titled link is clickable');
    same(await page.evaluate(() => document.querySelectorAll('#editor img').length), 1, 'a titled image is shown');

    console.log('\n=== numbered lists ===');
    const OL = 'Top.\n\n1. one\n2. two\n3. three';
    await edit(OL, 'one', true, ['Enter', 'Y'], 'Top.\n\n1. one\n2. Y\n3. two\n4. three', 'Enter at the end of an item moves the ones below down');
    await edit(OL, 'one', false, ['Enter'], 'Top.\n\n1. \n2. one\n3. two\n4. three', 'Enter at the start of an item does too');
    await edit(OL, 'three', true, ['Enter', 'Y'], 'Top.\n\n1. one\n2. two\n3. three\n4. Y', 'at the end of the list there is nothing to move');
    await edit('Top.\n\n1. one\n5. two\n6. three', 'one', true, ['Enter'], 'Top.\n\n1. one\n2. \n5. two\n6. three', 'a list that skips numbers keeps its gap');
    await edit('Top.\n\n1. one\n   - sub\n2. two\n\nAfter 1. text', 'one', true, ['Enter'], 'Top.\n\n1. one\n2. \n   - sub\n3. two\n\nAfter 1. text', 'nested items and text after the list are left alone');
    await edit('Top.\n\n1. one\n2. two', 'one', true, ['Enter', 'UNDO'], 'Top.\n\n1. one\n2. two', 'Undo puts the numbers back');
    await edit('Top.\n\n1. one\n\n1. other', 'one', true, ['Enter'], 'Top.\n\n1. one\n2. \n\n1. other', 'a blank line ends the list');

    console.log('\n=== a bold that wraps onto the next line ===');
    const WRAP = 'Top.\n\nThis is **very important\nand it goes on\nand continues here** in it.\n\nEnd.';
    await edit(WRAP, 'important', true, ['x'], 'Top.\n\nThis is **very importantx\nand it goes on\nand continues here** in it.\n\nEnd.', 'typing on the line it opens on');
    await edit(WRAP, 'goes', true, ['x'], 'Top.\n\nThis is **very important\nand it goesx on\nand continues here** in it.\n\nEnd.', 'on a line in the middle');
    await edit(WRAP, 'continues', true, ['x'], 'Top.\n\nThis is **very important\nand it goes on\nand continuesx here** in it.\n\nEnd.', 'on the line it closes on');
    await load(WRAP);
    same(await page.evaluate(() => document.querySelectorAll('#editor strong').length), 3, 'all three lines are shown bold');
    same(await page.evaluate(() => document.getElementById('editor').textContent.indexOf('**')), -1, 'with no asterisks on screen');
    const wrapSaid = await page.evaluate(async (d) => {
        const posts = [];
        window.chrome.webview.postMessage = (m) => posts.push(String(m));
        loadMarkdownContent(d);
        await new Promise(r => setTimeout(r, 300));
        try { window.getSelection().removeAllRanges(); } catch (e) {}
        speakSelection();
        await new Promise(r => setTimeout(r, 300));
        const first = posts.filter(p => p.startsWith('host_tts_play:')).map(p => JSON.parse(p.substring(14)).text);
        const rest = (_ttsChunks || []).map(c => chunkSpeechText(c));
        try { handleCommand('tts_stop'); } catch (e) {}
        return first.concat(rest).join(' | ');
    }, WRAP);
    same(wrapSaid.indexOf('**'), -1, 'Read Aloud says no asterisks: ' + wrapSaid.slice(0, 60));

    console.log('\n=== spaces typed at the start of a line with a marker do not pile up ===');
    for (const [what, m] of [['bullet', '- '], ['wide bullet', '-   '], ['number', '1. '], ['heading', '## '], ['quote', '> ']])
        await edit('Top.\n\n' + m + 'Line here\n\nEnd.', 'Line', false, ['Space', 'Space', 'End', 'x', 'y'], 'Top.\n\n' + m + 'Line herexy\n\nEnd.', what);
    await edit('Top.\n\nLine here\n\nEnd.', 'Line', false, ['Space', 'Space', 'End', 'x', 'y'], 'Top.\n\n  Line herexy\n\nEnd.', 'plain text keeps the two it was given');

    console.log('\n=== a space over the whole of a marked word leaves no empty marks ===');
    for (const [what, m] of [['bold', '**'], ['italic', '*'], ['struck', '~~'], ['bold with underscores', '__']]) {
        const over = ['SELECTLEFT', 'SELECTLEFT', 'SELECTLEFT', 'Space'];
        await edit('Top.\n\n- item with ' + m + 'abc' + m + ' after\n\nEnd.', 'abc', true, over, 'Top.\n\n- item with   after\n\nEnd.', what);
        await edit('Top.\n\nitem with ' + m + 'abc' + m + ' after\n\nEnd.', 'abc', true, over.concat(['UNDO']), 'Top.\n\nitem with ' + m + 'abc' + m + ' after\n\nEnd.', what + ', and Undo brings it back');
    }

    console.log('\n=== a selection that starts on a line of only spaces ===');
    const from = ['Enter', 'Space', 'SELECTRIGHT', 'SELECTRIGHT', 'SELECTRIGHT'];
    await edit('one\n\nabcdef\n\nend', 'one', true, from.concat(['Z']), 'one\n Zbcdef\n\nend', 'a letter over it goes where the selection was');
    await edit('one\n\nabcdef\n\nend', 'one', true, from.concat(['Enter']), 'one\n \nbcdef\n\nend', 'Enter splits there');
    await edit('one\n\nabcdef\n\nend', 'one', true, from.concat(['Delete', 'Z']), 'one\n Zbcdef\n\nend', 'and after Delete the next letter goes there');

    console.log('\n=== formatted text pasted into a list item ===');
    await edit('top\n\n- a\n- **xd**\n\nend', 'xd', false, ['ArrowRight', 'Enter', 'PASTE **bold** x'], 'top\n\n- a\n- **x**\n- **bold** x**d**\n\nend', 'bold before bold, in a new item');
    await edit('top\n\n- one **word** b\n\nend', 'or', false, ['PASTE **bold** x'], 'top\n\n- one **wbold** x**ord** b\n\nend', 'bold inside bold');
    await edit('top\n\n- [ ] one word b\n\nend', 'word', false, ['PASTE **bold** ', 'q'], 'top\n\n- [ ] one **bold** qword b\n\nend', 'into a task, and the next letter follows it');

    console.log('\n=== a table edit changes that cell ===');
    await edit('Top.\n\n|a|b|\n|-|:-:|\n|1|2|', '1', true, ['x'], 'Top.\n\n|a|b|\n|-|:-:|\n|1x|2|', 'tight spacing and the separator stay');
    await edit('Top.\n\n| long   | b |\n|---|---|\n| 1      | 2 |\n| 3      | 4 |', '3', true, ['x'], 'Top.\n\n| long   | b |\n|---|---|\n| 1      | 2 |\n| 3x      | 4 |', 'so do aligned rows, and the other rows');
    await edit('Top.\n\n  | a | b |\n  |---|---|\n  | 1 | 2 |', '1', true, ['x'], 'Top.\n\n  | a | b |\n  |---|---|\n  | 1x | 2 |', 'an indented table is a table');

    await load('Top.\n\n> one\n>\n> two');
    same(await page.evaluate(() => {
        const b = [...document.querySelectorAll('#editor .block')].find(x => x.getAttribute('data-raw') === '>');
        return blockHtmlToMarkdown(b);
    }), '>', 'the blank line in a quote serializes as itself');
} finally {
    await browser.close();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
