/**
 * Copy, cut and paste (page-suite.mjs).
 */
import fs from 'fs';
import path from 'path';
import { group, finish, here, sleep, appDir } from './page-suite.mjs';
import { settled } from './settle.mjs';
import { setLayout } from './layouts.mjs';

// The menus' Paste does what Ctrl+V does; Paste as Plain Text pastes the words only.
//
// Found 2026-11-21: Edit > Paste and right-click > Paste sent only the clipboard's plain
// text, so a paste from a web page lost its bold and links by menu and kept them by Ctrl+V.
// The host now sends the clipboard's HTML too (paste_rich:, as WPF reads it: CF_HTML with
// its header and fragment markers), and the page pastes it through the same function as
// the paste event (pasteLikeCtrlV). Paste as Plain Text is paste_text:. Ctrl+Shift+V asks
// the host for it (paste_plain). Preview and Source.
group('The Paste menu', { pad: true, width: 1100, host: true }, async ({ page, same }) => {
    const FRAGMENT = '<p>A <b>bold</b> word and <a href="https://y.com">a link</a></p>';
    const PLAIN = 'A bold word and a link';
    // The clipboard's own HTML layout, as WPF hands it to the host.
    const cfHtml = (frag) => {
        const body = '<html><body>\r\n<!--StartFragment-->' + frag + '<!--EndFragment-->\r\n</body></html>';
        return 'Version:0.9\r\nStartHTML:00000097\r\nEndHTML:' + String(97 + body.length).padStart(8, '0')
            + '\r\nStartFragment:00000133\r\nEndFragment:' + String(133 + frag.length).padStart(8, '0') + '\r\n' + body;
    };
    const saved = () => page.evaluate(() => (state.mode === 'source' ? sourceEditor.value : getMarkdownContent(false)));
    const startAtEnd = async (mode) => {
        await page.evaluate(() => { setSourceDocExt('md'); loadMarkdownContent('Start.'); });
        await page.evaluate((m) => handleCommand('view_set:mode:' + m), mode);
        await settled(page);
        if (mode === 'source') await page.evaluate(() => { sourceEditor.focus(); sourceEditor.setSelectionRange(6, 6); });
        else { const el = await page.$('#editor .block'); await el.click(); await page.keyboard.press('End'); }
    };
    const pasteEvent = (html, plain) => page.evaluate((h, p) => {
        const dt = new DataTransfer();
        if (h) dt.setData('text/html', h);
        dt.setData('text/plain', p);
        const target = state.mode === 'source' ? document.querySelector('#source-cm .cm-content') : document.getElementById('editor');
        target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, html, plain);

    for (const mode of ['wysiwyg', 'source']) {
        console.log('\n=== ' + mode + ' ===');
        await startAtEnd(mode);
        await pasteEvent(FRAGMENT, PLAIN);
        await settled(page);
        const byKey = await saved();
        same(mode + ': premise: Ctrl+V keeps the formatting as Markdown', /\*\*bold\*\*/.test(byKey) && /\]\(https:\/\/y\.com\)/.test(byKey), true);

        await startAtEnd(mode);
        await page.evaluate((m) => window.__host(m), 'paste_rich:' + JSON.stringify({ html: cfHtml(FRAGMENT), text: PLAIN }));
        await settled(page);
        same(mode + ': the menus\' Paste writes exactly what Ctrl+V writes', await saved(), byKey);

        await startAtEnd(mode);
        await page.evaluate((m) => window.__host(m), 'paste_text:' + PLAIN);
        await settled(page);
        same(mode + ': Paste as Plain Text writes the words only', await saved(), 'Start.' + PLAIN);

        // TypoZen's own copy carries its Markdown as plain text: that is what is pasted.
        await startAtEnd(mode);
        await page.evaluate((m) => window.__host(m), 'paste_rich:' + JSON.stringify({ html: cfHtml('<div data-source="typozen"><b>x</b></div>'), text: '**x** own' }));
        await settled(page);
        same(mode + ': TypoZen\'s own copy pastes its Markdown', await saved(), 'Start.**x** own');

        await startAtEnd(mode);
        await page.evaluate(() => { window.__sent = []; });
        await page.keyboard.down('Control'); await page.keyboard.down('Shift');
        await page.keyboard.press('KeyV');
        await page.keyboard.up('Shift'); await page.keyboard.up('Control');
        await settled(page);
        same(mode + ': Ctrl+Shift+V asks the host for Paste as Plain Text', JSON.stringify(await page.evaluate(() => window.__sent.filter(m => m === 'paste_plain'))), JSON.stringify(['paste_plain']));
    }
});

// One Markdown line pasted onto an empty line in Preview is that line, as written (2026-11-21).
//
// Until 0.21.28 a task item or a "* " bullet came out as its bare words, a callout header lost
// "> [!NOTE]", and an indented item came out as "  -   - item": copying a to-do onto a new
// line lost its box. Two lines pasted together were always right; one line went through the
// in-line paths (rendered then unwrapped, or typed in then list-formatted).
//
// Also: typing in a nested item keeps it nested, and a pasted edge space is saved as a space
// (both went wrong under Reveal, removed in 0.21.30; kept here for Preview).
group('On an empty line', { pad: true, width: 1100, host: true }, async ({ page, same }) => {
    const quiet = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 70)))));
    const md = () => page.evaluate(() => getMarkdownContent(false).replace(/\n+$/, ''));
    const load = async (doc) => {
        await page.evaluate((d) => { setSourceDocExt('md'); handleCommand('view_set:mode:wysiwyg'); loadMarkdownContent(d); }, doc);
        await quiet();
    };
    const pasteEvent = (t) => page.evaluate((x) => {
        const dt = new DataTransfer(); dt.setData('text/plain', x);
        document.getElementById('editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, t);
    const lineAt = (i) => page.evaluate((l) => { const r = document.querySelector('#editor .block[data-model-index="' + l + '"]').getBoundingClientRect(); return { x: r.left + 30, y: r.top + r.height / 2 }; }, i);

    console.log('\n=== one line pasted onto an empty line ===');
    for (const line of ['- [ ] task open', '- [x] task done', '* star bullet', '> [!NOTE] Callout title', '  - nested two', '- bullet', 'Plain **bold** end']) {
        for (const route of ['Ctrl+V', 'menu Paste']) {
            await load('Top\n\nBottom');
            await page.evaluate(() => { const el = document.querySelector('#editor .block[data-model-index="1"]'); focusBlock(el, 0); });
            if (route === 'Ctrl+V') await pasteEvent(line); else await page.evaluate((t) => window.__host('paste_text:' + t), line);
            await quiet();
            await page.keyboard.type('Q');
            await quiet();
            same(route + ' ' + JSON.stringify(line) + ', then typing', await md(), 'Top\n' + line + 'Q\nBottom');
        }
    }

    console.log('\n=== spaces that are part of the Markdown ===');
    await load('- top item\n  - nested two\nAfter');
    let p = await lineAt(1);
    await page.mouse.click(p.x, p.y);
    await page.keyboard.press('End');
    await page.keyboard.type('Z');
    p = await lineAt(2);
    await page.mouse.click(p.x, p.y);
    await quiet();
    same('typing at the end of a nested item keeps it nested', await md(), '- top item\n  - nested twoZ\nAfter');

    await load('## Heading two here\nNext');
    p = await lineAt(0);
    await page.mouse.click(p.x, p.y);
    await page.keyboard.press('Home');
    for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowRight');
    await pasteEvent('X ');
    await page.keyboard.type('Q');
    p = await lineAt(1);
    await page.mouse.click(p.x, p.y);
    await quiet();
    same('a pasted edge space is saved as a space, not a no-break space', await md(), '## Heading X Qtwo here\nNext');
});

// Pasting into the middle of a line, headless, through the real paste event.
//
// Two defects found by hand on 2026-09-25:
//   - a paste lost its own leading space: " there" after "Hello" became "Hellothere",
//     because the clean-up trimmed every paste, not only multi-paragraph ones;
//   - **bold** pasted into bold text saved as "**... **bold** ...**", which Markdown cannot
//     nest, and the reader saw stray asterisks.
group('Inside a line', { pad: true }, async ({ page, ok: assert }) => {
    await page.evaluate(m => loadMarkdownContent(m), 'Hello world here.\n\nThe **strong words** end.\n\nGo please.\n');
    await page.waitForFunction(() => document.querySelectorAll('#editor .block').length >= 3, { timeout: 10000 });

    // Put the caret after `word` inside `blockText`'s block, then paste `text`.
    const pasteAt = (blockText, word, text) => page.evaluate((bt, w, t) => {
        const block = Array.from(document.querySelectorAll('#editor .block')).find(b => b.innerText.includes(bt));
        block.focus();
        const tw = document.createTreeWalker(block, NodeFilter.SHOW_TEXT); let n;
        while ((n = tw.nextNode())) { const i = n.data.indexOf(w); if (i >= 0) {
            const r = document.createRange(); r.setStart(n, i + w.length); r.collapse(true);
            const s = getSelection(); s.removeAllRanges(); s.addRange(r); break; } }
        const dt = new DataTransfer(); dt.setData('text/plain', t);
        block.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        return getMarkdownContent(false);
    }, blockText, word, text);

    let md = await pasteAt('Hello world', 'Hello', ' there');
    assert(md.includes('Hello there world here.'), 'a paste keeps its leading space  (' + JSON.stringify(md.split('\n')[0]) + ')');

    md = await pasteAt('Go please.', 'Go', '   [weeping]   ');
    const spaced = md.split('\n').find(l => l.includes('[weeping]')) || '';
    assert(spaced === 'Go   [weeping]    please.',
        'a paste keeps an internal run of spaces  (' + JSON.stringify(spaced) + ')');

    md = await pasteAt('strong words', 'strong', ' **very**');
    const line = md.split('\n').find(l => l.includes('strong')) || '';
    assert(line === 'The **strong very words** end.', 'bold pasted into bold stays one bold run  (' + JSON.stringify(line) + ')');
    const shown = await page.evaluate(() => Array.from(document.querySelectorAll('#editor .block')).map(b => b.innerText).join('\n'));
    assert(!shown.includes('*'), 'and no asterisks on screen');
});

// Pasted code keeps its fence, its indentation, and its plain keywords.
//
// Almost nothing puts code on a clipboard as <pre><code>. An editor or a chat page emits
// one styled <div> per line with a coloured <span> per token, and some of those spans are
// bold -- so a pasted function arrived as prose with its indentation collapsed and its
// keywords turned into **def** and **return**. The fence was never lost; nothing had ever
// said "code" except the font.
//
// Run in a real browser because the converter is DOMParser and inline styles: jsdom would
// be asserting against a different implementation of the thing under test.
group('Code', {}, async ({ page, ok: assert }) => {
    const MONO = 'font-family: Consolas, monospace';

    const CASES = [
        {
            name: 'a <pre><code> block stays a fence',
            html: '<pre><code>def foo():\n    return 1</code></pre>',
            want: '```\ndef foo():\n    return 1\n```'
        },
        {
            name: 'a bare <pre> stays a fence',
            html: '<pre>def foo():\n    return 1</pre>',
            want: '```\ndef foo():\n    return 1\n```'
        },
        {
            name: 'styled lines with coloured, bold tokens become one fence',
            html: '<div style="' + MONO + '"><span style="color:#569cd6;font-weight:600">def</span> ' +
                  '<span style="color:#dcdcaa">foo</span>():</div>' +
                  '<div style="' + MONO + '">    <span style="color:#c586c0;font-weight:700">return</span> 1</div>',
            want: '```\ndef foo():\n    return 1\n```'
        },
        {
            name: 'consecutive monospace paragraphs are one fence, not two paragraphs',
            html: '<p style="font-family: monospace">git status</p>' +
                  '<p style="font-family: monospace">git commit</p>',
            want: '```\ngit status\ngit commit\n```'
        },
        {
            name: 'snippets separated by prose stay separate',
            html: '<div style="font-family: monospace">one</div><p>Text between.</p>' +
                  '<div style="font-family: monospace">two</div>',
            want: '```\none\n```\n\nText between.\n\n```\ntwo\n```'
        },
        {
            name: 'a monospaced run inside a sentence is inline code',
            html: '<p>Run <span style="' + MONO + '">npm test</span> first.</p>',
            want: 'Run `npm test` first.'
        },
        {
            name: '<code> in prose is still inline code',
            html: '<p>Run <code>npm test</code> first.</p>',
            want: 'Run `npm test` first.'
        },
        {
            name: 'prose that opts back out of a monospace wrapper stays prose',
            html: '<div style="font-family: monospace">' +
                  '<p style="font-family: Georgia, serif">Ordinary prose here.</p></div>',
            want: 'Ordinary prose here.'
        },
        {
            name: 'emphasis in ordinary prose survives all of this',
            html: '<p>Really <span style="font-weight:700">important</span> point.</p>',
            want: 'Really **important** point.'
        }
    ];
    await new Promise(r => setTimeout(r, 1500));

    const got = await page.evaluate((cases) => cases.map(c => htmlToMarkdown(c.html)), CASES);

    for (let i = 0; i < CASES.length; i++) {
        assert(got[i] === CASES[i].want,
            CASES[i].name + (got[i] === CASES[i].want ? '' :
                ' (got ' + JSON.stringify(got[i]) + ', wanted ' + JSON.stringify(CASES[i].want) + ')'));
    }
});

// Pasting at the end of a two-page document must not rewrite the beginning.
//
// Page mode mounts one range of a long file. A multi-line paste (what a browser
// copy becomes) inserts blocks, then renumbered every block on screen as 0, 1, 2.
// The paste's own undo snapshot writes each block back into the row that number
// names, so the page you were reading replaced the start of the file.
group('At the end, in pages', { width: 1280 }, async ({ page, ok: assert }) => {
    const info = (msg) => console.log('  ..   ' + msg);

    const N = 900;
    const lines = [];
    for (let i = 0; i < N; i++) lines.push('KEEP-' + String(i).padStart(4, '0'));
    const PASTE = 'PASTE-A\nPASTE-B\nPASTE-C';
    await page.evaluate(md => loadMarkdownContent(md), lines.join('\n'));
    await settled(page);
    await setLayout(page, 'pages');
    await settled(page);
    // The page turn measures and mounts after this call returns.
    await page.evaluate(() => goToModelBlock(DocumentModel.blocks.length - 1));
    await settled(page);

    const placed = await page.evaluate(() => ({
        n: DocumentModel.blocks.length,
        windowed: pageWindowingActive(),
        chunk: PageChunks.mounted,
        chunks: PageChunks.chunkCount(DocumentModel.blocks.length)
    }));
    info('blocks ' + placed.n + ', windowed ' + placed.windowed +
        ', range ' + placed.chunk + ' of ' + placed.chunks);
    assert(placed.n === N, 'the document is ' + N + ' blocks');
    assert(placed.windowed, 'two-page mode is windowed');
    assert(placed.chunk > 0, 'the caret range is not the first range');

    const before = await page.evaluate(() => DocumentModel.blocks[0].raw);
    await page.evaluate(t => {
        const n = DocumentModel.blocks.length;
        const el = editor.querySelector('.block[data-model-index="' + (n - 1) + '"]');
        if (!el) throw new Error('last block is not mounted');
        focusBlock(el, (el.innerText || '').length);
        insertPastedPlainText(t);
    }, PASTE);
    await settled(page);

    const after = await page.evaluate(() => ({
        first: DocumentModel.blocks[0].raw,
        tenth: DocumentModel.blocks[10].raw,
        at800: DocumentModel.blocks[800].raw,
        n: DocumentModel.blocks.length,
        tail: DocumentModel.blocks.slice(-4).map(b => b.raw)
    }));
    info('first block after paste: ' + JSON.stringify(after.first));
    info('tail: ' + JSON.stringify(after.tail));
    assert(after.first === before && after.first === 'KEEP-0000',
        'the first line is still the first line (' + JSON.stringify(after.first) + ')');
    assert(after.tenth === 'KEEP-0010',
        'a line near the start is untouched (' + JSON.stringify(after.tenth) + ')');
    assert(after.at800 === 'KEEP-0800',
        'the start of the later range is untouched (' + JSON.stringify(after.at800) + ')');
    assert(after.n === N + 2,
        'two new lines were added, the first joined the last line (' + after.n + ')');
    assert(after.tail[after.tail.length - 1] === 'PASTE-C' &&
        after.tail.indexOf('PASTE-B') >= 0,
        'the paste is at the end (' + JSON.stringify(after.tail) + ')');
});

// Cut or copy part of a document and paste it: with Ctrl+X, Ctrl+C and Ctrl+V and the real clipboard,
// the text goes back as it was (2026-12-24). Copied code lost its line breaks, and pictures went missing.
group('Cut, then paste', { clipboard: true, width: 1100, height: 800 }, async ({ page, same: is }) => {
    const same = (got, want, msg) => is(msg, got, want);
    const PIC = '![p](data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI2MCIgaGVpZ2h0PSI0MCI+PHJlY3Qgd2lkdGg9IjYwIiBoZWlnaHQ9IjQwIi8+PC9zdmc+)';
    const show = (t) => JSON.stringify(String(t).split(PIC).join('PICTURE').replace(/\u00a0/g, '<nbsp>'));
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
});

// Copy something in TypoZen, paste it back, get the same thing.
//
// The most basic operation in an editor, and it had no test that went through the actual
// clipboard handlers. The existing coverage called insertPastedPlainText() directly, which
// skips the copy handler, skips the DataTransfer, and skips the branch that decides whether
// the clipboard came from TypoZen or from somewhere else -- which is precisely where the
// bug was. It reported green while copying four lines and pasting them produced four lines
// with a blank between each.
//
// So this dispatches real copy and paste events carrying a real DataTransfer, and asserts
// on the document afterwards. Nothing is called directly.
group('Copy, then paste', { width: 1280 }, async ({ page, ok: assert }) => {
    const info = (msg) => console.log('  ..   ' + msg);

    /** Copy a range of blocks and paste it after another, through the real event handlers. */
    function roundTrip(fromIdx, toIdx, afterIdx) {
        const q = (i) => document.querySelector('.block[data-model-index="' + i + '"]');
        const a = q(fromIdx), z = q(toIdx), target = q(afterIdx);
        if (!a || !z || !target) return { ok: false, why: 'blocks not mounted' };

        const source = DocumentModel.blocks.slice(fromIdx, toIdx + 1).map(b => b.raw);

        const rg = document.createRange();
        rg.setStart(a, 0);
        rg.setEnd(z, z.childNodes.length);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(rg);

        // A real copy event, with a real DataTransfer for the handler to write into.
        const dt = new DataTransfer();
        const copyEv = new Event('copy', { bubbles: true, cancelable: true });
        Object.defineProperty(copyEv, 'clipboardData', { value: dt });
        document.getElementById('editor').dispatchEvent(copyEv);

        const clipPlain = dt.getData('text/plain');
        const clipHtml = dt.getData('text/html');

        // Put the caret at the end of the target block and paste the same DataTransfer back.
        focusBlock(target, (target.innerText || '').length);
        const before = DocumentModel.blocks.length;
        const pasteEv = new Event('paste', { bubbles: true, cancelable: true });
        Object.defineProperty(pasteEv, 'clipboardData', { value: dt });
        document.getElementById('editor').dispatchEvent(pasteEv);

        return {
            ok: true,
            source: source,
            clipPlain: clipPlain,
            clipHtmlHead: String(clipHtml).slice(0, 120),
            markedAsOurs: String(clipHtml).indexOf('data-source="typozen"') !== -1,
            added: DocumentModel.blocks.length - before,
            after: DocumentModel.blocks.slice(afterIdx, afterIdx + (toIdx - fromIdx) + 2).map(b => b.raw)
        };
    }

    // A small document, so every block is mounted and this is about the clipboard only.
    const doc = [
        'alpha one',
        'beta two',
        'gamma **three**',
        'delta `four`',
        '',
        'epsilon five',
        'zeta six'
    ].join('\n');
    await page.evaluate(m => loadMarkdownContent(m), doc);
    await settled(page);

    const before = await page.evaluate(() => DocumentModel.blocks.map(b => b.raw));
    info('document: ' + JSON.stringify(before));

    console.log('\n=== copy four consecutive lines, paste them back ===');
    const r = await page.evaluate(roundTrip, 0, 3, 5);
    assert(r.ok, 'the blocks under test are mounted' + (r.ok ? '' : ' -- ' + r.why));
    if (!r.ok) return;

    info('clipboard text/plain: ' + JSON.stringify(r.clipPlain));
    info('clipboard text/html : ' + JSON.stringify(r.clipHtmlHead));
    info('pasted region       : ' + JSON.stringify(r.after));

    assert(r.clipPlain === r.source.join('\n'),
        'the clipboard carries exactly the markdown of the copied blocks');
    assert(r.markedAsOurs,
        'the clipboard HTML is marked as TypoZen’s own, so paste uses the plain text');

    // The heart of it: four lines in, four lines out.
    assert(r.added === r.source.length - 1,
        'pasting ' + r.source.length + ' lines adds ' + (r.source.length - 1) +
        ' blocks, not more (' + r.added + ')');

    const pastedRegion = r.after.slice(0, r.source.length);
    const blanks = pastedRegion.filter(x => !String(x).trim()).length;
    assert(blanks === 0,
        'no blank line is invented between the pasted lines (' + blanks +
        ' in ' + JSON.stringify(pastedRegion) + ')');

    assert(pastedRegion.some(x => /\*\*three\*\*/.test(x)),
        'inline markdown survives the round trip rather than arriving as plain words');

    console.log('\n=== the document is otherwise untouched ===');
    const after = await page.evaluate(() => DocumentModel.blocks.map(b => b.raw));
    // The caret block keeps its text and gains the first pasted line, which is what a
    // paste at the end of a line means -- so look for the original text as a prefix,
    // not as a whole block.
    const joined = after.join('\n');
    const removed = before.filter(x => x.trim() && joined.indexOf(x) === -1);
    assert(removed.length === 0,
        'nothing that was in the document before has gone (' +
        JSON.stringify(removed.slice(0, 3)) + ')');

    // --- Select all, on a document the DOM only partly holds.
    //
    // Ctrl+A selects the editor's CONTENTS, and under virtualisation those contents are
    // a window onto the document, not the document. Walking the mounted blocks put 2,797
    // characters of a 205,842-character file on the clipboard -- 1% -- with nothing to
    // say so. Copy is no more allowed to be a projection of the document than saving is.
    // The failure Ed hit in amazon.md: select several paragraphs, copy, click a
    // caret somewhere else, paste. The old range was still remembered, so the paste
    // deleted it and wrote the clipboard back over the same lines. Nothing appeared
    // at the caret, and the cursor jumped to the end of the old selection.
    console.log('\n=== paste at a moved caret inserts there ===');
    await page.evaluate(() => loadMarkdownContent([
        '### Scenario',
        '',
        '**The Focus:** Scaling governance.',
        '',
        '- **Situation:** Sit one.',
        '- **Task:** Task two.',
        '- **Action:** Action three.',
        '- **Result:** Result four.',
        '',
        'After.'
    ].join('\n')));
    await settled(page);
    const moved = await page.evaluate(async () => {
        const blocks = () => Array.from(document.querySelectorAll('#editor .block'));
        const sit = blocks().find(b => (b.getAttribute('data-raw') || '').includes('Sit one'));
        const res = blocks().find(b => (b.getAttribute('data-raw') || '').includes('Result four'));
        const focus = blocks().find(b => (b.getAttribute('data-raw') || '').startsWith('**The Focus:**'));
        const rg = document.createRange();
        rg.setStart(sit, 0);
        rg.setEnd(res, res.childNodes.length);
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(rg);
        await new Promise(r => setTimeout(r, 60));
        const dt = new DataTransfer();
        const copyEv = new Event('copy', { bubbles: true, cancelable: true });
        Object.defineProperty(copyEv, 'clipboardData', { value: dt });
        document.getElementById('editor').dispatchEvent(copyEv);
        focusBlock(focus, (focus.innerText || '').length);
        await new Promise(r => setTimeout(r, 60));
        const pasteEv = new Event('paste', { bubbles: true, cancelable: true });
        Object.defineProperty(pasteEv, 'clipboardData', { value: dt });
        document.getElementById('editor').dispatchEvent(pasteEv);
        const raws = DocumentModel.blocks.map(b => b.raw);
        const s = getSelection();
        let caret = { where: 'none' };
        if (s && s.rangeCount && s.anchorNode) {
            const el = s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement;
            const b = el && el.closest ? el.closest('#editor .block') : null;
            if (b) {
                const pre = document.createRange();
                pre.selectNodeContents(b);
                pre.setEnd(s.anchorNode, s.anchorOffset);
                const off = pre.toString().length;
                const vis = b.innerText || '';
                caret = {
                    raw: b.getAttribute('data-raw'),
                    off: off,
                    atEnd: off === vis.length,
                    before: vis.slice(Math.max(0, off - 24), off)
                };
            }
        }
        return { raws: raws, caret: caret };
    });
    info('after moved paste: ' + JSON.stringify(moved.raws));
    info('caret: ' + JSON.stringify(moved.caret));
    const sitCount = moved.raws.filter(x => String(x).includes('Sit one')).length;
    assert(sitCount === 2,
        'the copied paragraphs stay, and a second copy is inserted (' + sitCount + ')');
    assert(String(moved.raws[2] || '').indexOf('**The Focus:**') === 0
        && String(moved.raws[2]).includes('Sit one'),
        'the paste starts at the caret, on the Focus line (' + JSON.stringify(moved.raws[2]) + ')');
    const resultBlocks = moved.raws.filter(x => String(x).includes('Result four'));
    assert(resultBlocks.length === 2, 'both Result lines are present');
    assert(moved.caret && moved.caret.atEnd && String(moved.caret.raw).includes('Result four')
        && String(moved.caret.before).indexOf('Result four') >= 0,
        'the caret is after the pasted block, as in Notepad (' + JSON.stringify(moved.caret) + ')');
    // The original four lines are still below the insert, not replaced by it.
    assert(moved.raws.filter(x => String(x) === '- **Task:** Task two.').length === 2,
        'the original Task line was not overwritten');

    console.log('\n=== paste at the start of a line keeps order and caret ===');
    const atStart = await page.evaluate(() => {
        loadMarkdownContent('**The Focus:** Scaling governance.\n\nKeep me.\n');
        const block = Array.from(document.querySelectorAll('#editor .block'))
            .find(b => (b.innerText || '').includes('Keep me'));
        const tw = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = tw.nextNode())) {
            const i = n.data.indexOf('Keep');
            if (i < 0) continue;
            const r = document.createRange();
            r.setStart(n, i);
            r.collapse(true);
            const s = getSelection();
            s.removeAllRanges();
            s.addRange(r);
            break;
        }
        const dt = new DataTransfer();
        dt.setData('text/plain', 'AAA\nBBB\n');
        const ev = new Event('paste', { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'clipboardData', { value: dt });
        document.getElementById('editor').dispatchEvent(ev);
        const raws = DocumentModel.blocks.map(b => b.raw);
        const s = getSelection();
        let caret = null;
        if (s && s.rangeCount && s.anchorNode) {
            const el = s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement;
            const b = el && el.closest ? el.closest('#editor .block') : null;
            if (b) {
                const pre = document.createRange();
                pre.selectNodeContents(b);
                pre.setEnd(s.anchorNode, s.anchorOffset);
                caret = { raw: b.getAttribute('data-raw'), off: pre.toString().length };
            }
        }
        return { raws: raws, caret: caret };
    });
    info('start-of-line paste: ' + JSON.stringify(atStart));
    const keepAt = atStart.raws.findIndex(x => String(x).includes('Keep me'));
    const aaaAt = atStart.raws.findIndex(x => String(x) === 'AAA');
    const bbbAt = atStart.raws.findIndex(x => String(x) === 'BBB');
    assert(aaaAt >= 0 && bbbAt === aaaAt + 1 && keepAt === bbbAt + 1,
        'AAA, BBB, then Keep me, in that order (' + JSON.stringify(atStart.raws) + ')');
    assert(atStart.caret && String(atStart.caret.raw).includes('Keep me') && atStart.caret.off === 0,
        'the caret is after the pasted lines, before the text that was there (' +
        JSON.stringify(atStart.caret) + ')');

    console.log('\n=== delete after moving the caret does not remove the old selection ===');
    const del = await page.evaluate(async () => {
        loadMarkdownContent([
            'Alpha line.',
            '- **Situation:** Sit one.',
            '- **Task:** Task two.',
            'Omega line.'
        ].join('\n'));
        const blocks = () => Array.from(document.querySelectorAll('#editor .block'));
        const sit = blocks().find(b => (b.getAttribute('data-raw') || '').includes('Sit one'));
        const task = blocks().find(b => (b.getAttribute('data-raw') || '').includes('Task two'));
        const omega = blocks().find(b => (b.getAttribute('data-raw') || '').startsWith('Omega'));
        const rg = document.createRange();
        rg.setStart(sit, 0);
        rg.setEnd(task, task.childNodes.length);
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(rg);
        await new Promise(r => setTimeout(r, 60));
        focusBlock(omega, 0);
        await new Promise(r => setTimeout(r, 60));
        const ev = new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true });
        document.getElementById('editor').dispatchEvent(ev);
        return DocumentModel.blocks.map(b => b.raw);
    });
    info('after delete at caret: ' + JSON.stringify(del));
    assert(del.some(x => String(x).includes('Sit one')) && del.some(x => String(x).includes('Task two')),
        'the paragraphs that were selected earlier are still there (' + JSON.stringify(del) + ')');

    console.log('\n=== cut with only a caret deletes nothing ===');
    const caretCut = await page.evaluate(() => {
        loadMarkdownContent('Alpha line.\nBeta line.\n');
        const b = document.querySelector('#editor .block');
        focusBlock(b, (b.innerText || '').length);
        const dt = new DataTransfer();
        const ev = new Event('cut', { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'clipboardData', { value: dt });
        document.getElementById('editor').dispatchEvent(ev);
        return { raws: DocumentModel.blocks.map(x => x.raw), plain: dt.getData('text/plain') };
    });
    assert(caretCut.raws[0] === 'Alpha line.' && caretCut.raws[1] === 'Beta line.' && caretCut.plain === '',
        'a cut with no selection leaves the line and the clipboard (' + JSON.stringify(caretCut) + ')');

    console.log('\n=== paste at the start of a marked line keeps the marker ===');
    const marked = await page.evaluate(() => {
        loadMarkdownContent('## Heading line\n> Quote line\n- List one\n- [ ] Task one\n');
        function atStart(needle) {
            const block = Array.from(document.querySelectorAll('#editor .block'))
                .find(b => (b.getAttribute('data-raw') || '').indexOf(needle) >= 0);
            focusBlock(block, 0);
            const dt = new DataTransfer();
            dt.setData('text/plain', 'AAA\nBBB\n');
            const ev = new Event('paste', { bubbles: true, cancelable: true });
            Object.defineProperty(ev, 'clipboardData', { value: dt });
            document.getElementById('editor').dispatchEvent(ev);
            return DocumentModel.blocks.map(x => x.raw);
        }
        const heading = atStart('Heading line');
        loadMarkdownContent('## Heading line\n> Quote line\n- List one\n- [ ] Task one\n');
        const quote = atStart('Quote line');
        loadMarkdownContent('## Heading line\n> Quote line\n- List one\n- [ ] Task one\n');
        const list = atStart('List one');
        loadMarkdownContent('## Heading line\n> Quote line\n- List one\n- [ ] Task one\n');
        const task = atStart('Task one');
        return { heading: heading, quote: quote, list: list, task: task };
    });
    info('marked pastes: ' + JSON.stringify(marked));
    function markerKept(raws, original) {
        const aaa = raws.indexOf('AAA');
        const bbb = raws.indexOf('BBB');
        const line = raws.indexOf(original);
        return aaa >= 0 && bbb === aaa + 1 && line === bbb + 1;
    }
    assert(markerKept(marked.heading, '## Heading line'),
        'a heading keeps its marker (' + JSON.stringify(marked.heading) + ')');
    assert(markerKept(marked.quote, '> Quote line'),
        'a quote keeps its marker (' + JSON.stringify(marked.quote) + ')');
    assert(markerKept(marked.list, '- List one'),
        'a list item keeps its marker (' + JSON.stringify(marked.list) + ')');
    assert(markerKept(marked.task, '- [ ] Task one'),
        'a task keeps its marker (' + JSON.stringify(marked.task) + ')');

    console.log('\n=== select all copies the document, not the window ===');
    // A BIG document, loaded here on purpose.
    //
    // The document above is seven lines, so every block is mounted and this assertion
    // would hold however broken the copy path was -- a test that cannot fail is worse
    // than no test, because it reads as cover. The fault needs a DOM that is a window:
    // virtualisation engages around 2000 blocks.
    await page.evaluate(() => {
        const big = [];
        for (let i = 0; i < 3000; i++) {
            big.push('Paragraph ' + i + ' with enough words in it to occupy a line or so.');
        }
        loadMarkdownContent(big.join('\n\n'));
    });
    await settled(page);

    const all = await page.evaluate(() => {
        const ed = document.getElementById('editor');
        const range = document.createRange();
        range.selectNodeContents(ed);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        return {
            virt: !!DocumentModel.virtEnabled,
            mounted: ed.querySelectorAll('.block').length,
            modelBlocks: DocumentModel.blocks.length,
            copied: selectionToPlainText().length,
            whole: DocumentModel.toMarkdown().length
        };
    });
    info(all.mounted + ' of ' + all.modelBlocks + ' blocks mounted (virt ' + all.virt +
         '); select-all copied ' + all.copied + ' of ' + all.whole + ' chars');
    // The premise first: if the DOM holds everything, the assertion below proves nothing.
    assert(all.virt && all.mounted < all.modelBlocks,
        'the document is virtualised, so the DOM really is a window (' +
        all.mounted + ' of ' + all.modelBlocks + ')');
    assert(all.copied === all.whole,
        'select all copies every character of the document (' +
        all.copied + ' of ' + all.whole + ')');

    // And the same question of the save path, which is the one with a file at stake.
    const saved = await page.evaluate(() => getMarkdownContent(false).length);
    assert(saved === all.whole,
        'and what would be saved is the whole document too (' + saved + ')');

    console.log('\n=== select all cut takes the document, not the window ===');
    const cut = await page.evaluate(() => {
        const ed = document.getElementById('editor');
        const range = document.createRange();
        range.selectNodeContents(ed);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        const before = DocumentModel.toMarkdown();
        const virtBefore = !!DocumentModel.virtEnabled;
        const mountedBefore = ed.querySelectorAll('.block').length;
        const modelBefore = DocumentModel.blocks.length;
        const dt = new DataTransfer();
        const ev = new Event('cut', { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'clipboardData', { value: dt });
        ed.dispatchEvent(ev);
        return {
            virtBefore: virtBefore,
            mountedBefore: mountedBefore,
            modelBefore: modelBefore,
            clip: dt.getData('text/plain').length,
            wholeBefore: before.length,
            after: DocumentModel.toMarkdown().length,
            modelBlocks: DocumentModel.blocks.length
        };
    });
    info('cut clipboard ' + cut.clip + ' of ' + cut.wholeBefore +
        '; model now ' + cut.after + ' chars, ' + cut.modelBlocks + ' blocks');
    assert(cut.virtBefore && cut.mountedBefore < cut.modelBefore,
        'cut ran on a windowed document (' + cut.mountedBefore + ' of ' + cut.modelBefore + ')');
    assert(cut.clip === cut.wholeBefore,
        'select all cut copies every character (' + cut.clip + ' of ' + cut.wholeBefore + ')');
    assert(cut.after === 0 || cut.modelBlocks <= 1,
        'and the model is emptied rather than left holding the rest of the file');

    console.log('\n=== export HTML is the document, not the window ===');
    // Reload a virtualised document — the cut above emptied it.
    await page.evaluate(() => {
        const big = [];
        for (let i = 0; i < 3000; i++) {
            big.push('Paragraph ' + i + ' with enough words in it to occupy a line or so.');
        }
        loadMarkdownContent(big.join('\n\n'));
    });
    await settled(page);
    const exp = await page.evaluate(() => {
        const html = generateExportHtml();
        const n = (html.match(/class="block"/g) || []).length;
        return {
            virt: !!DocumentModel.virtEnabled,
            mounted: document.getElementById('editor').querySelectorAll('.block').length,
            modelBlocks: DocumentModel.blocks.length,
            exportedBlocks: n
        };
    });
    info('export ' + exp.exportedBlocks + ' blocks; mounted ' + exp.mounted +
        ' of ' + exp.modelBlocks);
    assert(exp.virt && exp.mounted < exp.modelBlocks,
        'export runs against a windowed DOM (' + exp.mounted + ' of ' + exp.modelBlocks + ')');
    assert(exp.exportedBlocks === exp.modelBlocks,
        'export HTML contains every model block (' + exp.exportedBlocks +
        ' of ' + exp.modelBlocks + ')');

    console.log('\n=== paste inside a heading and a link keeps the Markdown ===');
    const revealPaste = await page.evaluate(() => {
        try {
            loadMarkdownContent('## Heading two here');
            const b = document.querySelector('#editor .block');
            const tw = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
            let n;
            while ((n = tw.nextNode())) {
                const idx = n.data.indexOf(' here');
                if (idx >= 0) {
                    const r = document.createRange();
                    r.setStart(n, idx);
                    r.collapse(true);
                    const s = getSelection();
                    s.removeAllRanges();
                    s.addRange(r);
                    break;
                }
            }
            pasteLikeCtrlV('', 'X', false);
            const afterFirst = getMarkdownContent(false);
            pasteLikeCtrlV('', 'Y', false);
            const afterSecond = getMarkdownContent(false);

            loadMarkdownContent('See [a link](https://x.test) now');
            const lb = document.querySelector('#editor .block');
            const tw2 = document.createTreeWalker(lb, NodeFilter.SHOW_TEXT);
            let ln;
            while ((ln = tw2.nextNode())) {
                const li = ln.data.indexOf('a link');
                if (li >= 0) {
                    const r2 = document.createRange();
                    r2.setStart(ln, li);
                    r2.setEnd(ln, li + 1);
                    const s2 = getSelection();
                    s2.removeAllRanges();
                    s2.addRange(r2);
                    break;
                }
            }
            pasteLikeCtrlV('', 'THE', false);
            const afterLink = getMarkdownContent(false);
            return { afterFirst, afterSecond, afterLink };
        } finally {}
    });
    assert(revealPaste.afterFirst === '## Heading twoX here',
        'paste once keeps ## heading (' + JSON.stringify(revealPaste.afterFirst) + ')');
    assert(revealPaste.afterSecond === '## Heading twoXY here',
        'paste twice keeps ## heading (' + JSON.stringify(revealPaste.afterSecond) + ')');
    assert(revealPaste.afterLink === 'See [THE link](https://x.test) now',
        'paste inside link keeps link markdown (' + JSON.stringify(revealPaste.afterLink) + ')');

    console.log('\n=== Find-bar checkbox focus does not throw on Edit > Paste / Select All ===');
    const findChk = await page.evaluate(() => {
        openFindBar();
        const inp = document.getElementById('findInput');
        const chk = document.querySelector('#findBar input[type="checkbox"]');
        inp.value = 'abc';
        let threw = false;
        try {
            chk.focus();
            pasteLikeCtrlV('', 'XYZ', false);
            handleCommand('cmd:select_all');
        } catch (e) {
            threw = e && e.message ? e.message : String(e);
        }
        const val = inp.value;
        if (typeof closeFindBar === 'function') closeFindBar();
        return { threw, val };
    });
    assert(!findChk.threw && findChk.val === 'abc',
        'Find checkbox focus neither throws nor edits #findInput (' + JSON.stringify(findChk) + ')');

    console.log('\n=== Source focus clears Find box memory without a click ===');
    const srcClr = await page.evaluate(() => {
        setSourceDocExt('md');
        loadMarkdownContent('one two');
        handleCommand('view_set:mode:source');
        openFindBar();
        const inp = document.getElementById('findInput');
        inp.focus();
        inp.value = 'one';
        inp.setSelectionRange(0, 1);
        sourceEditor.focus();
        sourceEditor.setSelectionRange(7, 7);
        rememberSelection(true);
        pasteLikeCtrlV('', ' MENU', false);
        const docVal = sourceEditor.value;
        const findVal = inp.value;
        if (typeof closeFindBar === 'function') closeFindBar();
        handleCommand('view_set:mode:wysiwyg');
        return { docVal, findVal };
    });
    assert(srcClr.docVal === 'one two MENU' && srcClr.findVal === 'one',
        'Source focus routes paste to Source rather than stale Find input (' + JSON.stringify(srcClr) + ')');

    console.log('\n=== Rich-HTML single-line paste keeps leading/trailing spaces ===');
    const richEdge = await page.evaluate(() => {
        setSourceDocExt('md');
        loadMarkdownContent('## Heading two');
        let b = document.querySelector('#editor .block');
        focusBlock(b, 'Heading two'.length);
        pasteLikeCtrlV(' and <b>bold</b>', ' and bold', false);
        const pWithPlain = getMarkdownContent(false);

        loadMarkdownContent('## Heading two');
        b = document.querySelector('#editor .block');
        focusBlock(b, 'Heading two'.length);
        pasteLikeCtrlV(' and <i>ital</i>', '', false);
        const pHtmlOnly = getMarkdownContent(false);

        loadMarkdownContent('## Heading two');
        handleCommand('view_set:mode:source');
        sourceEditor.focus();
        sourceEditor.setSelectionRange('## Heading two'.length, '## Heading two'.length);
        pasteLikeCtrlV(' and <b>bold</b>', ' and bold', false);
        const sWithPlain = sourceEditor.value;

        loadMarkdownContent('One');
        handleCommand('view_set:mode:wysiwyg');
        b = document.querySelector('#editor .block');
        focusBlock(b, 3);
        pasteLikeCtrlV('&nbsp;and <b>bold</b>', '\u00a0and bold', false);
        const pNbspPlain = getMarkdownContent(false);

        loadMarkdownContent('One');
        b = document.querySelector('#editor .block');
        focusBlock(b, 3);
        pasteLikeCtrlV('&nbsp;and <b>bold</b>', '', false);
        const pNbspHtmlOnly = getMarkdownContent(false);

        loadMarkdownContent('## Heading two');
        handleCommand('view_set:mode:source');
        sourceEditor.focus();
        sourceEditor.setSelectionRange('## Heading two'.length, '## Heading two'.length);
        const dtSrc1 = new DataTransfer();
        dtSrc1.setData('text/html', ' and <b>bold</b>');
        dtSrc1.setData('text/plain', ' and bold');
        const evSrc1 = new Event('paste', { bubbles: true, cancelable: true });
        Object.defineProperty(evSrc1, 'clipboardData', { value: dtSrc1 });
        sourceEditor.dispatchEvent(evSrc1);
        const sCtrlVLead = sourceEditor.value;

        loadMarkdownContent('Hello world');
        sourceEditor.focus();
        sourceEditor.setSelectionRange(6, 6);
        const dtSrc2 = new DataTransfer();
        dtSrc2.setData('text/html', '<b>big</b>  ');
        dtSrc2.setData('text/plain', 'big  ');
        const evSrc2 = new Event('paste', { bubbles: true, cancelable: true });
        Object.defineProperty(evSrc2, 'clipboardData', { value: dtSrc2 });
        sourceEditor.dispatchEvent(evSrc2);
        const sCtrlVTrail = sourceEditor.value;

        handleCommand('view_set:mode:wysiwyg');
        return { pWithPlain, pHtmlOnly, sWithPlain, pNbspPlain, pNbspHtmlOnly, sCtrlVLead, sCtrlVTrail };
    });
    assert(richEdge.pWithPlain === '## Heading two and **bold**',
        'Preview rich-HTML paste keeps leading space (' + JSON.stringify(richEdge.pWithPlain) + ')');
    assert(richEdge.pHtmlOnly === '## Heading two and *ital*',
        'Preview HTML-only paste keeps leading space (' + JSON.stringify(richEdge.pHtmlOnly) + ')');
    assert(richEdge.sWithPlain === '## Heading two and **bold**',
        'Source rich-HTML paste keeps leading space (' + JSON.stringify(richEdge.sWithPlain) + ')');
    assert(richEdge.pNbspPlain === 'One and **bold**',
        'Preview NBSP+plain paste keeps leading space (' + JSON.stringify(richEdge.pNbspPlain) + ')');
    assert(richEdge.pNbspHtmlOnly === 'One and **bold**',
        'Preview NBSP HTML-only paste keeps leading space (' + JSON.stringify(richEdge.pNbspHtmlOnly) + ')');
    assert(richEdge.sCtrlVLead === '## Heading two and **bold**',
        'Source Ctrl+V paste keeps leading space (' + JSON.stringify(richEdge.sCtrlVLead) + ')');
    assert(richEdge.sCtrlVTrail === 'Hello **big**  world',
        'Source Ctrl+V paste keeps trailing double space (' + JSON.stringify(richEdge.sCtrlVTrail) + ')');

    console.log('\nCLIPBOARD ROUND TRIP PASSED');
});

// Editing a large (virtualised) document must not corrupt it or move the view.
//
// Everything here is a bug that shipped, and all of it came from one habit: treating a
// mounted DOM element as if it were the document. Under virtualisation it is not -- it is
// a temporary painting of a window into DocumentModel, and mountVirtWindow() replaces
// every element in it.
//
//   1. data-model-index went stale on insert/delete. syncMountedToModel() writes each
//      mounted element's data-raw back into the model slot its attribute names, so after
//      a mid-document paste the still-mounted neighbours wrote themselves into the rows
//      the splice had just moved -- silently overwriting real text. Pasting three
//      paragraphs destroyed the blank line after the caret and shifted the next line up.
//
//   2. invalidateHeights() threw away every measured height on any structural edit, so
//      the next prefixHeight() for a row 850 blocks down was rebuilt from estimates and
//      the viewport pin moved with the error -- 1562px per pasted block.
//
//   3. editor.focus() scrolls #editor into view, and #editor is the whole document, so
//      its top edge is above the viewport unless you are at line 1. Undo found the right
//      block and then scrolled to the top of the document before placing the caret.
//
//   4. The paste loop chained off the element createBlock returned, which the remount had
//      already detached. focusBlock() on a detached node left currentActiveBlock pointing
//      at the first block in the mounted window, and undo stored *that* as the edit site.
//
// The assertions are on the document text and on what is on screen, not on internals:
// a paste must produce exactly the expected document, and must not move the reader.
group('Undo in the middle of a long file', { pad: true, width: 1280 }, async ({ page, ok: assert }) => {
    const info = (msg) => console.log('  ..   ' + msg);

    const PASTE = ['PASTED-A one', '', 'PASTED-B two', '', 'PASTED-C three'].join('\n');

    /** Park mid-document and put the caret at the end of a real, visible, non-empty block. */
    async function parkCaret(page) {
        return page.evaluate(async () => {
            const sleep = (ms) => new Promise(r => setTimeout(r, ms));
            for (let i = 0; i < 3; i++) {
                mainContainer.scrollTop = DocumentModel.prefixHeight(850);
                await sleep(400);
            }
            const host = mainContainer.getBoundingClientRect();
            let el = null;
            editor.querySelectorAll('.block').forEach(b => {
                if (el) return;
                const r = b.getBoundingClientRect();
                if (r.bottom > host.top + 80 && r.top < host.bottom
                    && (b.innerText || '').trim().length > 10) el = b;
            });
            if (!el) return { caretIdx: -1 };
            focusBlock(el, (el.innerText || '').length);
            await sleep(200);
            const sel = window.getSelection();
            const at = sel && sel.anchorNode ? getAncestorBlock(sel.anchorNode) : null;
            return {
                caretIdx: DocumentModel.modelIndexOfEl(at),
                scrollTop: Math.round(mainContainer.scrollTop),
                firstVisibleIdx: firstVisibleModelIndex()
            };
        });
    }

    /** Model index of the topmost block actually on screen — "what the reader is looking at". */
    function firstVisibleModelIndexSrc() {
        window.firstVisibleModelIndex = function () {
            const host = mainContainer.getBoundingClientRect();
            let idx = -1;
            editor.querySelectorAll('.block').forEach(b => {
                if (idx >= 0) return;
                const r = b.getBoundingClientRect();
                if (r.bottom > host.top + 2 && r.top < host.bottom) {
                    idx = DocumentModel.modelIndexOfEl(b);
                }
            });
            return idx;
        };
    }

    await page.evaluateOnNewDocument(firstVisibleModelIndexSrc);
    await page.evaluate(firstVisibleModelIndexSrc);

    const md = fs.readFileSync(path.join(appDir, 'tests', 'large-scroll-mixed.md'), 'utf8');
    await page.evaluate(m => loadMarkdownContent(m), md);
    await settled(page);

    assert(await page.evaluate(() => DocumentModel.virtEnabled === true),
        'the test document is large enough to virtualise (otherwise this proves nothing)');

    console.log('\n=== focusing a block does not scroll the document to the top ===');
    {
        // #editor is the whole contenteditable document, so plain focus() scrolls its
        // top edge into view -- i.e. to line 1. Every caller sets the caret itself
        // straight afterwards, so the browser's choice is always wrong. This is what
        // sent undo to the top of the document.
        const r = await page.evaluate(async () => {
            const sleep = (ms) => new Promise(r => setTimeout(r, ms));
            for (let i = 0; i < 3; i++) {
                mainContainer.scrollTop = DocumentModel.prefixHeight(850);
                await sleep(400);
            }
            const before = Math.round(mainContainer.scrollTop);
            const host = mainContainer.getBoundingClientRect();
            let el = null;
            editor.querySelectorAll('.block').forEach(b => {
                if (el) return;
                const rr = b.getBoundingClientRect();
                if (rr.bottom > host.top + 80 && rr.top < host.bottom) el = b;
            });
            focusBlock(el, 0);
            await sleep(300);
            return { before: before, after: Math.round(mainContainer.scrollTop) };
        });
        info('scrollTop ' + r.before + ' -> ' + r.after);
        assert(r.before > 1000 && Math.abs(r.after - r.before) < 200,
            'focusBlock() mid-document leaves the view where it was, not at line 1');
    }

    console.log('\n=== pasting mid-document does not corrupt the document ===');

    // The document as the app itself serialises it. Comparing against the file on disk
    // would fail on round-trip whitespace differences that are not what is under test.
    const baseline = await page.evaluate(() => getMarkdownContent(false));
    const rawsBefore = await page.evaluate(() => DocumentModel.blocks.map(b => b.raw));
    const park = await parkCaret(page);
    assert(park.caretIdx > 100, 'caret parked mid-document at model block ' + park.caretIdx);
    info('first visible block before the paste: ' + park.firstVisibleIdx);
    if (!(park.caretIdx > 100)) return;

    const caretRaw = await page.evaluate(i => DocumentModel.blocks[i].raw, park.caretIdx);
    await page.evaluate(t => insertPastedPlainText(t), PASTE);
    await settled(page);

    const actual = await page.evaluate(() => getMarkdownContent(false));
    const pasted = PASTE.split('\n');
    const around = await page.evaluate((i) =>
        DocumentModel.blocks.slice(i, i + 6).map(b => b.raw), park.caretIdx);
    const wantAround = [
        caretRaw + pasted[0],
        pasted[1],
        pasted[2],
        pasted[3],
        pasted[4]
    ];
    assert(JSON.stringify(around.slice(0, 5)) === JSON.stringify(wantAround),
        'the pasted blocks land at the caret, in order, with nothing merged or dropped');
    if (JSON.stringify(around.slice(0, 5)) !== JSON.stringify(wantAround)) {
        info('got:  ' + JSON.stringify(around.slice(0, 5)));
        info('want: ' + JSON.stringify(wantAround));
    }

    // The strong one, and the assertion that caught the overwritten blank line: every
    // OTHER block in the document must be untouched. Block counts matched while the
    // content did not, so counting is not enough -- compare the whole list.
    const norm = (s) => String(s).replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    const rawsAfter = await page.evaluate(() => DocumentModel.blocks.map(b => b.raw));
    const wantRaws = rawsBefore.slice();
    wantRaws.splice(park.caretIdx, 1, caretRaw + pasted[0], pasted[1], pasted[2],
        pasted[3], pasted[4]);
    let firstDiff = -1;
    for (let i = 0; i < Math.max(wantRaws.length, rawsAfter.length); i++) {
        if (wantRaws[i] !== rawsAfter[i]) { firstDiff = i; break; }
    }
    assert(firstDiff === -1,
        'every other block in the document is untouched (' + rawsAfter.length +
        ' blocks, expected ' + wantRaws.length + ')');
    if (firstDiff >= 0) {
        info('first differing block: ' + firstDiff);
        info('  got:  ' + JSON.stringify(String(rawsAfter[firstDiff]).slice(0, 60)));
        info('  want: ' + JSON.stringify(String(wantRaws[firstDiff]).slice(0, 60)));
    }
    assert(actual.length > baseline.length,
        'the pasted text really is in the serialised document');

    console.log('\n=== pasting does not move the reader ===');
    const afterPaste = await page.evaluate(() => ({
        firstVisibleIdx: firstVisibleModelIndex(),
        scrollTop: Math.round(mainContainer.scrollTop)
    }));
    info('first visible block after the paste: ' + afterPaste.firstVisibleIdx +
        ' (scrollTop ' + park.scrollTop + ' -> ' + afterPaste.scrollTop + ')');
    assert(Math.abs(afterPaste.firstVisibleIdx - park.firstVisibleIdx) <= 2,
        'the block on screen before the paste is still the block on screen after it');

    console.log('\n=== undo restores the document and stays at the edit site ===');
    const caretForUndo = await page.evaluate(() => HistoryManager._captureCaret());
    assert(caretForUndo && Math.abs(caretForUndo.blockIndex - park.caretIdx) <= 6,
        'the caret undo will store is the paste site, not the top of the mounted window (' +
        (caretForUndo ? caretForUndo.blockIndex : 'null') + ' vs ' + park.caretIdx + ')');

    await page.evaluate(() => HistoryManager.undo());
    await settled(page);
    const undone = await page.evaluate(() => ({
        content: getMarkdownContent(false),
        firstVisibleIdx: firstVisibleModelIndex(),
        stillPasted: DocumentModel.blocks.filter(b => /PASTED-/.test(b.raw || '')).length
    }));
    assert(undone.stillPasted === 0, 'undo removed the pasted text');
    assert(norm(undone.content) === norm(baseline),
        'undo restored the original document exactly');
    info('first visible block after undo: ' + undone.firstVisibleIdx);
    assert(undone.firstVisibleIdx > 100,
        'undo did NOT jump to the top of the document (first visible block ' +
        undone.firstVisibleIdx + ')');
    assert(Math.abs(undone.firstVisibleIdx - park.firstVisibleIdx) <= 8,
        'undo left the reader where the edit was (' + undone.firstVisibleIdx +
        ' vs ' + park.firstVisibleIdx + ')');

    console.log('\n=== deleting across blocks does not corrupt the document ===');
    {
        // The other two callers of the model splice. Same stale-index defect, so the
        // same guard has to cover them.
        const before = await page.evaluate(() => getMarkdownContent(false));
        const cut = await page.evaluate(async () => {
            const sleep = (ms) => new Promise(r => setTimeout(r, ms));
            const start = firstVisibleModelIndex() + 1;
            const raws = DocumentModel.blocks.slice(start, start + 4).map(b => b.raw);
            const a = lineOnPage(start);
            const b = lineOnPage(start + 3);
            if (!a || !b) return { ok: false };
            const r = document.createRange();
            r.setStart(a.firstChild || a, 0);
            r.setEnd(b, b.childNodes.length);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(r);
            await sleep(120);
            deleteSelection();
            await sleep(400);
            return { ok: true, start: start, removed: raws };
        });
        assert(cut.ok, 'selected four consecutive blocks mid-document');

        const after = await page.evaluate((s) => ({
            content: getMarkdownContent(false),
            around: DocumentModel.blocks.slice(s - 2, s + 3).map(b => b.raw)
        }), cut.start);

        // Every line that was NOT in the deleted range must still be present, in order.
        const gone = cut.removed.join('\n');
        const survives = norm(before).split('\n').filter(l =>
            l.trim() && gone.indexOf(l) === -1);
        const nowText = norm(after.content);
        const missing = survives.filter(l => nowText.indexOf(l) === -1);
        assert(missing.length === 0,
            'a cross-block delete removes only the selection (' + missing.length +
            ' untouched lines went missing' +
            (missing.length ? ': ' + JSON.stringify(missing.slice(0, 3)) : '') + ')');
    }
});

await finish();
