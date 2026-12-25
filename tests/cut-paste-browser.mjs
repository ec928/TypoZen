/**
 * Cut or copy part of a document and paste it: with Ctrl+X, Ctrl+C and Ctrl+V and the real clipboard,
 * the text goes back as it was (2026-12-24). Copied code lost its line breaks, and pictures went missing.
 *
 *   node tests/cut-paste-browser.mjs          (TZ_ROOT=<folder> to test another copy)
 */
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';

const appDir = process.env.TZ_ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0, failed = 0;
const PIC = '![p](data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI2MCIgaGVpZ2h0PSI0MCI+PHJlY3Qgd2lkdGg9IjYwIiBoZWlnaHQ9IjQwIi8+PC9zdmc+)';
const show = (t) => JSON.stringify(String(t).split(PIC).join('PICTURE').replace(/\u00a0/g, '<nbsp>'));
function same(got, want, msg) {
    if (got === want) { passed++; console.log('  OK   ' + msg); }
    else { failed++; console.error('  FAIL ' + msg + '\n         got  ' + show(got) + '\n         want ' + show(want)); }
}

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 30000 });
try {
    await browser.defaultBrowserContext().overridePermissions('file://', ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']);
    const page = await browser.newPage();
    await page.setViewport({ width: 1100, height: 800 });
    page.on('pageerror', e => { failed++; console.error('  FAIL page threw: ' + e.message); });
    await page.goto('file:///' + path.join(appDir, 'TypoZen_Template.html').replace(/\\/g, '/'), { waitUntil: 'load' });
    await page.waitForFunction(() => typeof handleCommand === 'function', { timeout: 15000 });
    const rest = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 60)))));
    const ctrl = async (k) => { await page.keyboard.down('Control'); await page.keyboard.press(k); await page.keyboard.up('Control'); await rest(); };
    const doc = () => page.evaluate(() => getMarkdownContent(false));
    const open = async (md) => { await page.evaluate(t => { setSourceDocExt('md'); handleCommand('view_set:mode:preview'); loadMarkdownContent(t); }, md); await rest(); };
    // A place is [word, characters into it], or 'before' / 'after' the picture.
    const select = async (from, to) => {
        await page.evaluate((from, to) => {
            const point = (at) => {
                if (typeof at === 'string') { const i = editor.querySelector('img'); return [i.parentNode, [...i.parentNode.childNodes].indexOf(i) + (at === 'after' ? 1 : 0)]; }
                const tw = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
                for (let n; (n = tw.nextNode());) { const i = n.nodeValue.indexOf(at[0]); if (i >= 0) return [n, i + at[1]]; }
            };
            editor.focus();
            getSelection().setBaseAndExtent(...point(from), ...point(to));
        }, from, to);
        await rest();
    };
    const back = async (md, from, to, msg) => {
        await open(md); await select(from, to); await ctrl('x');
        const cut = await doc(); await ctrl('v');
        same(cut === md ? 'nothing was cut' : await doc(), md, msg);
    };
    const paste = async (md, at, text, want, msg) => {
        await open(md); await select(at, at); await page.evaluate(t => navigator.clipboard.writeText(t), text); await ctrl('v');
        await page.keyboard.type('Q'); await rest();
        same(await doc(), want, msg);
    };

    console.log('\n=== code ===');
    const code = 'top\n\n```js\nlet aa = 1;\n  let bb = 2;\n\nlet cc = 3;\n```\n\nend';
    await back(code, ['aa', 1], ['bb', 1], 'part of two lines');
    await back(code, ['let aa', 0], ['let bb', 0], 'a line and the indent of the next');
    await back(code, ['bb', 1], ['cc', 1], 'over a blank line');
    await open(code); await select(['aa', 0], ['cc', 1]); await ctrl('c');
    const copied = await page.evaluate(async () => { const i = (await navigator.clipboard.read())[0]; return [await navigator.clipboard.readText(), await (await i.getType('text/html')).text()]; });
    same(copied[0], 'aa = 1;\n  let bb = 2;\n\nlet c', 'other apps get the lines');
    same(/<pre>aa = 1;\n {2}let/.test(copied[1]), true, 'and so do Word and mail');
    await paste(code, ['aa', 0], 'x;\n  y;\n    ', code.replace('aa', 'x;\n  y;\n    Qaa'), 'pasted code keeps its indents');

    console.log('\n=== spaces and line breaks ===');
    await back('- one two\n- three\n\nend', ['one', 3], ['three', 0], 'the end of a bullet with its space and break');
    await back('- one\n\nnext\n\nend', ['one', 3], ['next', 0], 'the blank line under a list');
    await back('- one\n- two\n\nnext\nlast\n\nend', ['two', 1], ['last', 2], 'from a bullet into the plain lines under the list');
    await paste('one two\n\nend', ['one', 3], ' ', 'one Q two\n\nend', 'a space alone pastes');

    console.log('\n=== from Word ===');
    await open('ab cd\n\nend'); await select(['ab', 3], ['ab', 3]);
    await page.evaluate(() => navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob(['<h2>Title</h2><p>Some <b>bold</b>\nwords</p>'], { type: 'text/html' }), 'text/plain': new Blob(['x'], { type: 'text/plain' }) })]));
    await ctrl('v');
    same(await doc(), 'ab Title\n\nSome **bold** wordscd\n\nend', 'a heading pasted after words is words, and its lines are whole');

    console.log('\n=== bold ===');
    for (const [kind, mark] of [['a line', ''], ['a bullet', '- '], ['a task', '- [ ] '], ['a heading', '## '], ['a quote', '> ']]) {
        await back(mark + 'one **bold** x\n\nend', ['one', 2], ['bold', 2], 'half a bold word and what is before it, in ' + kind);
        await back(mark + 'one **bold** x\n\nend', ['one', 3], ['bold', 2], 'and with only the space before it');
        await back(mark + 'one **bold** x\n\nend', ['bold', 2], [' x', 2], 'and the other half');
    }

    console.log('\n=== "#" in a heading ===');
    for (const [from, want, what] of [['## Issue', '## Issue #42', 'a number typed after a heading'], ['## Issue ##', '## Issue #42 ##', 'a heading written with closing marks keeps them']]) {
        await open(from + '\n\nend'); await select(['Issue', 5], ['Issue', 5]); await page.keyboard.type(' #42', { delay: 60 }); await rest();
        same(await doc(), want + '\n\nend', what);
    }

    console.log('\n=== pictures ===');
    const pic = 'top\n\n' + PIC + '\n\n```js\ncode\n```\n\nend';
    await paste(pic, 'before', 'A\nB', pic.replace(PIC, () => 'A\nBQ' + PIC), 'lines pasted before one');
    await paste(pic, 'after', 'A\nB', pic.replace(PIC, () => PIC + 'A\nBQ'), 'lines pasted after one');
    await paste('- ' + PIC + '\n\nend', 'before', 'A\nB', '- A\n- BQ' + PIC + '\n\nend', 'and in a list');
    await back(pic, ['top', 0], 'before', 'the lines above one');
    await back(pic, 'before', ['code', 4], 'one and the code under it');
    await open(pic); await select('after', ['code', 2]); await page.keyboard.press('Delete'); await rest();
    same(await doc(), 'top\n\n' + PIC + '\n\n```js\nde\n```\n\nend', 'a delete from after one into code leaves it');
    await open(pic); await select('before', 'after'); await page.keyboard.press('End'); await page.keyboard.type('Q'); await rest();
    same(await doc(), pic.replace(PIC, () => PIC + 'Q'), 'End on a selected one stays on its line');
} finally {
    await browser.close();
}
console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
