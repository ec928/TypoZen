/**
 * What must hold for every real file.
 */
import fs from 'fs';
import path from 'path';
import { group, finish, sleep, here } from './page-suite.mjs';

// Things that must hold for every real file, not for a case someone thought of. The same idea as
// real-files-roundtrip-browser, which found in seconds what about a hundred suites had not.
//
//   1. Whole file: load it, and what would be saved is the file. Toggle to Source and back, and
//      it still is. (The roundtrip suite works a block at a time; this catches what happens
//      between blocks: blank lines, splitting, joining.)
//   2. Read Aloud never says markup: no **, ](, [!, or a line's own # or > marker.
//   3. Nothing in a file can run: no script, iframe, object or embed, no on* attribute, no
//      javascript: address, whatever the file says.
//
// With the rest of the development folder when it is there, and a list of hostile lines, so it
// means the same on any machine.
group('What a real file keeps', { seconds: 150, width: 1100, height: 800, host: true }, async ({ page, ok }) => {
    const repo = path.join(here, '..');
    const started = Date.now();

    const HOSTILE = [
        '<script>window.__pwned = 1</script>', '<img src=x onerror="window.__pwned=1">', '<iframe src="javascript:window.__pwned=1"></iframe>',
        '[x](javascript:window.__pwned=1)', '[x](JaVa\tScRiPt:window.__pwned=1)', '[x](vbscript:msgbox(1))', '[x](data:text/html,<script>1</script>)',
        '![x](javascript:window.__pwned=1)', '![x" onerror="window.__pwned=1](a.png)', '[x" onmouseover="window.__pwned=1](https://e.com)',
        '[x](https://e.com" onmouseover="window.__pwned=1)', '<svg onload="window.__pwned=1">', '<a href="javascript:window.__pwned=1">x</a>',
        '`<script>window.__pwned=1</script>`', '**<img src=x onerror=window.__pwned=1>**', '| <script>window.__pwned=1</script> |\n|---|\n| x |',
        '```html" onload="window.__pwned=1\ncode\n```', '> [!NOTE] <img src=x onerror=window.__pwned=1>', '# <img src=x onerror=window.__pwned=1>',
        '- <img src=x onerror=window.__pwned=1>', '@@TZTAG0@@ @@TZCODE0@@ literal placeholders',
    ];
    const SPEECH = [
        ['**bold** word', 'bold word'], ['*it* word', 'it word'], ['~~gone~~ word', 'gone word'], ['`code` word', 'code word'],
        ['[text](https://e.com/p) word', 'text word'], ['[text](https://e.com "T") word', 'text word'], ['# Heading', 'Heading'], ['> Quote', 'Quote'],
        ['- item', 'item'], ['1. item', 'item'], ['> [!WARNING]', 'Warning'], ['> [!NOTE] My title', 'My title'], ['![a picture](a.png)', 'a picture'],
        ['![a picture](a.png "T")', 'a picture'],
    ];

    const files = [];
    (function walk(d, depth) {
        if (depth > 6) return;
        let list = [];
        try { list = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
        for (const e of list) {
            if (/^(node_modules|\.git|bin|obj|dist|dist-\w+|packages|vendor)$/i.test(e.name)) continue;
            const p = path.join(d, e.name);
            if (e.isDirectory()) walk(p, depth + 1);
            else if (/\.(md|markdown)$/i.test(e.name)) { try { if (fs.statSync(p).size < 400000) files.push(p); } catch (x) {} }
        }
    })(process.env.PROPERTIES_QUICK !== '1' && fs.existsSync(path.join(repo, '..', 'MediaSuite.slnx')) ? path.join(repo, '..') : path.join(repo, 'tests'), 0);
    if (process.env.PROPERTIES_QUICK === '1') { files.push(path.join(repo, 'README.md'), path.join(repo, 'CLAUDE.md')); }

    const failures = [];
    const fail = (check, where, detail) => failures.push({ check, where, detail });
    await page.evaluate(() => { localStorage.clear(); handleCommand('view_set:mode:preview'); setSourceDocExt('md'); });

    const norm = (s) => s.replace(/^﻿/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const firstDiff = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };
    let lines = 0, spoken = 0;

    // 1. Whole files. Compared without the file's final newlines, which the document does not hold.
    const trimEnd = (s) => s.replace(/\n+$/, '');
    for (const f of files) {
        const text = trimEnd(norm(fs.readFileSync(f, 'utf8'))).replace(/\0/g, '');
        lines += text.split('\n').length;
        const rel = path.relative(repo, f);
        const loaded = await page.evaluate((t) => { handleCommand('view_set:mode:preview'); loadMarkdownContent(t); return getMarkdownContent(false); }, text);
        if (trimEnd(loaded) !== text) { const i = firstDiff(trimEnd(loaded), text); fail('load then save', rel, JSON.stringify(text.slice(Math.max(0, i - 40), i + 40)) + ' became ' + JSON.stringify(trimEnd(loaded).slice(Math.max(0, i - 40), i + 40))); }
    }
    // Toggling is slow per file, so the ten largest, which have the most in them. In the
    // version smoke (PROPERTIES_QUICK: this repo's test files and README) only the long file
    // that builds in batches, which is where a toggle cut the file.
    const quick = process.env.PROPERTIES_QUICK === '1';
    const largest = quick ? files.filter(f => path.basename(f) === 'band-1600.md').slice(0, 1)
        : files.slice().sort((a, b) => fs.statSync(b).size - fs.statSync(a).size).slice(0, 10);
    for (const f of largest) {
        const text = trimEnd(norm(fs.readFileSync(f, 'utf8'))).replace(/\0/g, '');
        await page.evaluate((t) => { handleCommand('view_set:mode:preview'); loadMarkdownContent(t); }, text);
        await sleep(100);
        await page.evaluate(() => handleCommand('view_set:mode:source'));
        await sleep(250);
        // Every moment after the switch, not only once it has settled: a save can come at any
        // time, and while Preview was still building this read part of the file, and Ctrl+S
        // wrote it to disk (1,500 lines of 1,600, 2026-10-30).
        const reads = await page.evaluate(async () => {
            const out = [];
            handleCommand('view_set:mode:preview');
            for (let i = 0; i < 30; i++) {
                out.push(getMarkdownContent({ flushActive: true }));
                await new Promise(r => setTimeout(r, 30));
            }
            return out;
        });
        const wrong = reads.findIndex(r => trimEnd(r) !== text);
        if (wrong >= 0) { const back = trimEnd(reads[wrong]); const i = firstDiff(back, text); fail('Source and back', path.relative(repo, f), 'read ' + wrong + ': ' + back.split('\n').length + ' lines of ' + text.split('\n').length + ' near ' + JSON.stringify(text.slice(Math.max(0, i - 40), i + 40))); }
    }

    // 1a. Saved the moment a long file opens, while its lines are still plain text: every
    // line as written, an edited one with only its edit (2026-12-23: leading spaces were lost).
    const EARLY = Array.from({ length: 1000 }, (_, i) => i % 4 ? '  ' + ['`- **b**` x `**![a](p)**` y', '**bold** end', '`- x`  two  spaces'][i % 4 - 1] : '- item ' + i).join('\n');
    const early = await page.evaluate((t) => {
        handleCommand('view_set:mode:preview');
        loadMarkdownContent(t);
        const saved = getMarkdownContent(false).replace(/\n+$/, '');
        const b = [...document.querySelectorAll('#editor .block')][1];
        const plain = b.hasAttribute('data-tz-paint') && !b.firstElementChild;
        b.firstChild.appendData('Z');
        return { saved, plain, edited: blockHtmlToMarkdown(b), raw: b.getAttribute('data-raw') };
    }, EARLY);
    if (!early.plain) fail('saved while opening', 'setup', 'the lines were already formatted, so this proves nothing');
    if (early.saved !== EARLY) fail('saved while opening', 'save', JSON.stringify(early.saved.slice(Math.max(0, firstDiff(early.saved, EARLY) - 40)).slice(0, 80)));
    if (early.edited !== early.raw + 'Z') fail('saved while opening', 'edit', JSON.stringify(early.raw) + ' became ' + JSON.stringify(early.edited));

    // 1b. Hard-wrapped bold: shown bold with no asterisks, and every line still saves as written.
    const WRAPPED = 'Top.\n\nThis is **very important\nand it goes on\nand continues here** in the sentence.\n\n- **a list item\n  that wraps** here\n\nA lone ** stays as written.\n\nAnd 2 ** 3\nis ** not bold? it is.';
    const wrapped = await page.evaluate(async (t) => {
        handleCommand('view_set:mode:preview');
        loadMarkdownContent(t);
        await new Promise(r => setTimeout(r, 150));
        const bs = [...document.querySelectorAll('#editor .block')];
        return {
            saved: getMarkdownContent(false),
            lines: bs.map(b => [b.getAttribute('data-raw'), b.textContent, !!b.querySelector('strong'), blockHtmlToMarkdown(b), blockDomToMarkdown(b)]),
        };
    }, WRAPPED);
    if (wrapped.saved !== WRAPPED) fail('hard-wrapped bold', 'save', JSON.stringify(wrapped.saved));
    for (const [raw, shown, strong, viaSave, viaDom] of wrapped.lines) {
        if (viaSave !== raw) fail('hard-wrapped bold', 'save logic', JSON.stringify(raw) + ' became ' + JSON.stringify(viaSave));
        if (viaDom !== raw) fail('hard-wrapped bold', 'rebuild', JSON.stringify(raw) + ' became ' + JSON.stringify(viaDom));
        if (/very important|it goes on|continues here|a list item|that wraps/.test(raw)) {
            if (!strong) fail('hard-wrapped bold', 'shown', JSON.stringify(raw) + ' is not bold');
            if (shown.indexOf('**') >= 0) fail('hard-wrapped bold', 'shown', JSON.stringify(shown) + ' shows asterisks');
        }
        if (/A lone/.test(raw) && (strong || shown.indexOf('**') < 0)) fail('hard-wrapped bold', 'lone', 'a lone ** must stay as written: ' + JSON.stringify(shown));
    }

    // 1c. An edit in a line whose bold began on the line before, or ends on the next: only what was edited changes. The first (last)
    // ** left on the line was taken for the one drawn for the screen, and another word lost its bold (2026-12-29).
    const acrossEdits = await page.evaluate(async () => {
        const line = async function (text, i, edit) {
            loadMarkdownContent(text);
            await new Promise(r => setTimeout(r, 100));
            const b = [...document.querySelectorAll('#editor .block')][i];
            return edit(b, b.querySelector('strong'));
        };
        const cutAt = (n) => (b, bold) => { const r = document.createRange(); r.setStart(bold.firstChild, n); r.collapse(true); const c = cutLine(b, r); return c.head + '|' + c.tail; };
        const without = (which) => (b) => { const all = b.querySelectorAll('strong'); all[which < 0 ? all.length - 1 : which].remove(); return blockHtmlToMarkdown(b); };
        const load = async (text) => { loadMarkdownContent(text); await new Promise(r => setTimeout(r, 100)); editor.focus(); };
        const select = (i, a, j, b) => drawSelection({ index: i, offset: a }, { index: j, offset: b });
        const type = (text) => document.execCommand('insertText', false, text);
        const doc = () => { DocumentModel.syncMountedToModel(); return DocumentModel.blocks.map(b => b.raw).join('|'); };
        const copied = async (text, i, a, j, b) => { await load(text); select(i, a, j, b); return selectionToPlainText().replace(/\n/g, '|'); };
        const typed = async (text, i, a, b, erase) => { await load(text); select(i, a, i, b); if (erase) { document.execCommand('delete'); await new Promise(r => setTimeout(r, 50)); } type('word'); await new Promise(r => setTimeout(r, 100)); return doc(); };
        const joined = async (text, i, a, j, b) => { await load(text); select(i, a, j, b); return joinAcrossLines(documentLines(), multiLineSelection()).lines.join('|'); };
        const pasted = (raw, i, at) => load(raw).then(() => { const r = insertMarkdownIntoLine(documentLines()[i], at, '*x*', at, i); return r ? r.raw : 'refused'; });
        return [
            // Off the page the line was drawn without the bold it is in, two letters longer: Copy took the wrong ones.
            ['copied after it', await copied('A **bold\nruns on** and more', 1, 12, 1, 16), 'more'],
            ['copied from inside it', await copied('A **bold\nruns on** and more', 0, 4, 1, 4), '**ld|runs**'],
            ['deleted from inside it', await joined('A **bold\nruns on** and more', 0, 4, 1, 4), 'A **bo on** and more'],
            ['pasted after it', await pasted('A **bold\nruns on** and more', 1, 12), 'runs on** and *x*more'],
            ['other bold inside it', await (async () => { await load('**see __init__\nfor more** end'); select(0, 0, 0, 0); type('Q'); return doc(); })(), '**Qsee __init__|for more** end'],
            ['typed over all of it', await typed('text **bold\nruns on** end', 0, 5, 9, false), 'text **word|runs on** end'],
            ['typed after deleting it', await typed('text **bold\nruns on** end', 0, 5, 9, true), 'text **word**|**runs on** end'],
            ['its bold deleted', await line('A **bold\nruns on** and **x** end', 1, without(0)), ' and **x** end'],
            ['its bold deleted, at the end', await line('A **x** and **bold\nruns on** end', 0, without(-1)), 'A **x** and '],
            ['cut inside it', await line('A **bold\nruns on** and *x* end', 1, cutAt(4)), 'runs**| **on** and *x* end'],
            ['cut inside it, before its end', await line('A *x* **bold\nruns on** end', 0, cutAt(2)), 'A *x* **bo**|**ld'],
            ['cut after its last word', await line('A **bold\nruns on** and more', 1, cutAt(7)), 'runs on**| and more'],
        ].map(([what, got, want]) => [what, got.replace(/\u00a0/g, ' '), want]);
    });
    for (const [what, got, want] of acrossEdits) if (got.trim() !== want.trim()) fail('hard-wrapped bold', what, JSON.stringify(got) + ', not ' + JSON.stringify(want));

    // 2. Read Aloud: known lines exactly, then every real line for leftover markup.
    await page.evaluate(() => { handleCommand('view_set:mode:preview'); loadMarkdownContent('x'); });
    for (const [line, want] of SPEECH) {
        const said = await page.evaluate((l) => new ReadingParagraph('markdown', 0, l).text, line);
        if (said !== want) fail('Read Aloud says', line, JSON.stringify(said) + ' instead of ' + JSON.stringify(want));
    }
    for (const f of files) {
        const text = norm(fs.readFileSync(f, 'utf8'));
        const bad = await page.evaluate((text) => {
            const out = []; let n = 0;
            for (const raw of splitMarkdownToBlockRaws(text)) {
                // Code is said as written, and a literal marker in a sentence is the author's.
                if (!raw.trim() || raw.indexOf('\n') >= 0 || /`|\\|\*{4}/.test(raw)) continue;      // "****" has no words to be bold: it is said and shown
                n++;
                const said = new ReadingParagraph('markdown', 0, raw).text;
                // An indented # is not a heading, so only a line's own marker counts.
                if (/\*\*\S|\S\*\*/.test(said) || /\]\(|^\[![A-Za-z]+\]/.test(said) || /^(#{1,6}\s|>\s)/.test(raw) && /^(#{1,6}\s|>\s)/.test(said)) out.push([raw, said]);
            }
            return { n, out };
        }, text);
        spoken += bad.n;
        bad.out.forEach(b => fail('markup read aloud', path.relative(repo, f), JSON.stringify(b[0].slice(0, 110)) + ' says ' + JSON.stringify(b[1].slice(0, 110))));
    }

    // 3. Nothing runs. In the page, connected, so an onerror would fire.
    const allText = HOSTILE.slice();
    for (const f of files) allText.push(norm(fs.readFileSync(f, 'utf8')));
    for (const t of allText) {
        const bad = await page.evaluate((text) => {
            const out = [];
            const check = (el) => {
                el.querySelectorAll('script,iframe,object,embed,link,meta,base').forEach(n => out.push('<' + n.tagName.toLowerCase() + '>'));
                el.querySelectorAll('*').forEach(n => {
                    for (const a of n.attributes) {
                        if (/^on/i.test(a.name)) out.push(n.tagName + ' ' + a.name);
                        if (/^(href|src|action|formaction|xlink:href)$/i.test(a.name) && /^\s*(javascript|vbscript)\s*:/i.test(a.value.replace(/[\x00-\x20]/g, ''))) out.push(n.tagName + ' ' + a.name + '=' + a.value);
                    }
                });
            };
            for (const raw of splitMarkdownToBlockRaws(text)) {
                if (!raw.trim()) continue;
                const el = createPreviewBlockEl(raw, false);
                check(el);
                if (out.length) { out.unshift(raw.slice(0, 100)); break; }
            }
            return out;
        }, t);
        if (bad.length) fail('could run', bad[0], bad.slice(1).join(', '));
    }
    await page.evaluate((list) => {
        const box = document.createElement('div');
        document.body.appendChild(box);
        for (const raw of list) box.appendChild(createPreviewBlockEl(raw, false));
    }, HOSTILE);
    await sleep(300);
    if (await page.evaluate(() => window.__pwned)) fail('could run', 'hostile list', 'a hostile line actually ran');

    const byCheck = {};
    failures.forEach(b => { byCheck[b.check] = (byCheck[b.check] || 0) + 1; });
    if (lines < 100) fail('not looking', '', 'only ' + lines + ' lines');
    failures.slice(0, Number(process.env.TZ_SHOW || 25)).forEach(b => ok(false, b.check + ' in ' + b.where + '\n         ' + b.detail));
    ok(!failures.length, 'every file loads, saves, is read aloud and stays harmless');
    console.log(`files=${files.length} lines=${lines} spokenLines=${spoken} failures=${failures.length} ${JSON.stringify(byCheck)} seconds=${Math.round((Date.now() - started) / 1000)}`);
});

await finish();
