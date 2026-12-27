/**
 * What leaves the page: HTML export and printing.
 */
import fs from 'fs';
import path from 'path';
import { group, finish, here, sleep } from './page-suite.mjs';
import { settled } from './settle.mjs';
import { layoutCmd, setLayout } from './layouts.mjs';

// Export to HTML holds the whole document, including what was typed a moment ago, in every
// layout and in Source (2026-11-22).
//
// The export is built from the document model, not the screen, so a long document is not cut
// to the part on screen. This checks it: every block's text is in the exported page, in order,
// for real files in three layouts; and a word typed just before exporting is in it -- typed in
// Preview, and typed in Source without switching back.
group('Export as HTML', { width: 1400, host: true }, async ({ page, ok: assert }) => {
    const FILES = [path.join(here, '..', 'README.md'), path.join(here, '..', 'docs', 'known-issues.md'), path.join(here, 'large-scroll-mixed.md')];
    const LAYOUTS = { 'Preview, Scroll': layoutCmd('scroll'), 'Preview, 2-Col Pages': layoutCmd('pages') };
    const squash = (s) => String(s || '').replace(/[\s ​﻿]+/g, '');
    // The export's text, block by block, as a reader of the HTML file would see it.
    const exported = () => page.evaluate(() => {
        const d = new DOMParser().parseFromString(generateExportHtml(), 'text/html');
        return d.body.textContent;
    });
    for (const file of FILES) {
        const md = fs.readFileSync(file, 'utf8');
        for (const [label, cmd] of Object.entries(LAYOUTS)) {
            const tag = path.basename(file) + ', ' + label;
            await page.evaluate((c) => { handleCommand('view_set:mode:preview'); handleCommand(c); }, cmd);
            await page.evaluate((m) => { setSourceDocExt('md'); loadMarkdownContent(m); }, md);
            await new Promise(r => setTimeout(r, 800));
            // Every block, rendered on its own from the model: its first line must be in the export, in order.
            const blocks = await page.evaluate(() => DocumentModel.blocks.map((b, i) => { const el = createPreviewBlockEl(b.raw, false, i); document.body.appendChild(el); const t = el.textContent; el.remove(); return t; }));
            const hay = squash(await exported());
            const probes = blocks.map(b => { const first = String(b || '').split('\n').find(l => squash(l)) || ''; return squash(first).slice(0, 60); });
            const seen = {}; probes.forEach(p => { if (p) seen[p] = (seen[p] || 0) + 1; });
            let at = 0, missing = -1, checked = 0;
            for (let i = 0; i < probes.length; i++) {
                const p = probes[i]; if (!p) continue;
                if (seen[p] > 1) { if (hay.indexOf(p) < 0) { missing = i; break; } checked++; continue; }
                const k = hay.indexOf(p, at); if (k < 0) { missing = i; break; }
                at = k + p.length; checked++;
            }
            assert(missing < 0, tag + ': every block is in the export, in order (' + checked + ' of ' + blocks.length + ' blocks with text)' + (missing >= 0 ? ' -- first missing ' + missing + ': ' + JSON.stringify(blocks[missing].slice(0, 60)) : ''));
        }
    }
    // A word typed just now is in the export: Preview, then Source without switching back.
    const md = fs.readFileSync(path.join(here, '..', 'README.md'), 'utf8');
    await page.evaluate((m) => { handleCommand('view_set:mode:preview'); handleCommand('view_set:layout:scroll'); loadMarkdownContent(m); }, md);
    await new Promise(r => setTimeout(r, 800));
    const at = await page.evaluate(() => { const b = [...document.querySelectorAll('#editor .block')].find(x => x.querySelector('p') && x.textContent.length > 40 && !x.querySelector('code, a, strong')); b.scrollIntoView(); const r = b.getBoundingClientRect(); return { x: r.left + 5, y: r.top + r.height / 2 }; });
    await page.mouse.click(at.x, at.y); await page.keyboard.press('End'); await page.keyboard.type(' QzPreviewWord');
    assert(squash(await exported()).indexOf('QzPreviewWord') >= 0, 'a word typed in Preview a moment ago is in the export');
    await page.evaluate(() => handleCommand('view_set:mode:source'));
    await new Promise(r => setTimeout(r, 600));
    await page.evaluate(() => { const se = sourceEditor; se.focus(); se.setSelectionRange(se.value.length, se.value.length); });
    await page.keyboard.type(' QzSourceWord');
    const src = squash(await exported());
    assert(src.indexOf('QzSourceWord') >= 0, 'a word typed in Source a moment ago is in the export, without switching back');
    assert(src.indexOf('QzPreviewWord') >= 0, 'and so is the one typed in Preview before');
    // The cause, held at its root: in Source, syncing the (stale) Preview blocks into the
    // model must not overwrite what was typed in Source. Everything that reads the model
    // in Source (Find characters, the export) depends on it.
    await page.keyboard.type(' QzSecondWord');
    const kept = await page.evaluate(() => { DocumentModel.syncMountedToModel(); return DocumentModel.toMarkdown(); });
    assert(kept.indexOf('QzSecondWord') >= 0 && kept.indexOf('QzSourceWord') >= 0, 'in Source, a sync from the page leaves the words typed in Source in the document model');
});

// Print / Export PDF loses nothing: every block of a real document is in the PDF, in order,
// in every layout (2026-11-22).
//
// print-browser counts pages ("more than 60"); a PDF one page short would pass it.
// This reads the text of every page and finds each block's text there, in document order
// (whitespace ignored, so line wrapping and table cells cannot fail it). A missing page, a
// cut-off last page or a dropped block is a FAIL that names the first missing block.
group('Printing every line', { seconds: 150, width: 1400, host: true }, async ({ page, ok: assert }) => {
    const FILES = (process.env.FILES || [path.join(here, '..', 'README.md'), path.join(here, '..', 'docs', 'known-issues.md'), path.join(here, 'large-scroll-mixed.md')].join(',')).split(',');
    const LAYOUTS = { 'Preview, Scroll': layoutCmd('scroll'), 'Preview, 2-Col Pages': layoutCmd('pages') };
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const squash = (s) => String(s || '').replace(/[\s ​﻿]+/g, '');
    for (const file of FILES) {
        const md = fs.readFileSync(file, 'utf8');
        for (const [label, cmd] of Object.entries(LAYOUTS)) {
            const tag = path.basename(file) + ', ' + label;
            await page.evaluate((c) => { handleCommand('view_set:mode:preview'); handleCommand(c); }, cmd);
            await page.evaluate((m) => { setSourceDocExt('md'); loadMarkdownContent(m); }, md);
            await new Promise(r => setTimeout(r, 900));
            // A document that is all on screen prints the live editor ('' = already whole);
            // a longer one prints a whole copy built from the model.
            const prep = await page.evaluate(() => tzPreparePrint());
            const total = await page.evaluate(() => DocumentModel.blocks.length);
            if (prep !== '' && prep !== 'ok:' + total) { assert(false, tag + ': a whole copy to print from (' + prep + ' of ' + total + ')'); continue; }
            await page.emulateMediaType('print');
            await new Promise(r => setTimeout(r, 300));
            // What each block shows, from what is printed. Pictures and empty lines have no
            // text to find; they are skipped, not passed.
            const blocks = await page.evaluate((copy) => [...document.querySelectorAll(copy ? '#editor.tz-print-copy .block' : '#editor .block')].map(b => b.innerText || ''), prep !== '');
            if (blocks.length !== total) { assert(false, tag + ': what prints has every block (' + blocks.length + ' of ' + total + ')'); continue; }
            // CONTROL=1: hide one block from print, as a lost page would; this must FAIL.
            if (process.env.CONTROL) await page.evaluate((copy) => { const bs = document.querySelectorAll(copy ? '#editor.tz-print-copy .block' : '#editor .block'); const b = [...bs].reverse().find(x => (x.innerText || '').trim().length > 20); b.style.display = 'none'; }, prep !== '');
            const pdf = await page.pdf({ format: 'A4' });
            const doc = await pdfjs.getDocument({ data: new Uint8Array(pdf), isEvalSupported: false }).promise;
            let text = '';
            for (let i = 1; i <= doc.numPages; i++) text += (await (await doc.getPage(i)).getTextContent()).items.map(it => it.str).join('');
            try { await doc.cleanup(); } catch (e) { }
            const hay = squash(text);
            let at = 0, missing = -1, checked = 0;
            // A block's own text, or the start of it for a long one. Text that occurs once in
            // the document must be found in order; repeated text (a fixture's repeated table)
            // only present, or the search jumps to a later copy and everything after "misses".
            // The first line only: a page break inside a table or code block puts the page
            // number and a repeated table header between its lines, which is printing, not loss.
            const probes = blocks.map(b => { const first = String(b || '').split('\n').find(l => squash(l)) || ''; const w = squash(first); return w.length > 60 ? w.slice(0, 60) : w; });
            const seen = {}; probes.forEach(p => { if (p) seen[p] = (seen[p] || 0) + 1; });
            for (let i = 0; i < blocks.length; i++) {
                const probe = probes[i];
                if (!probe) continue;
                if (seen[probe] > 1) { if (hay.indexOf(probe) < 0) { missing = i; break; } checked++; continue; }
                const k = hay.indexOf(probe, at);
                // A table or code block's last line too: a block cut off at a page edge keeps
                // its first line.
                if (k >= 0) {
                    const lines = String(blocks[i] || '').split('\n').filter(l => squash(l));
                    if (lines.length > 1) {
                        const lastLine = squash(lines[lines.length - 1]).slice(0, 60);
                        if (hay.indexOf(lastLine, k) < 0) { missing = i; break; }
                    }
                }
                if (k < 0) {
                    if (process.env.DEBUG) {
                        let j = i - 1; while (j > 0 && !probes[j]) j--;
                        const pk = hay.indexOf(probes[j], Math.max(0, at - probes[j].length - 5));
                        const m = probe.match(/v\d+_/); const vk = m ? hay.indexOf(m[0]) : -1;
                        console.log('  ..   miss at block ' + i + ' probe=' + JSON.stringify(probe.slice(0, 50)) + '\n       PDF after previous block: ' + JSON.stringify(hay.slice(pk, pk + 260)) + (m ? '\n       first ' + m[0] + ' in PDF: ' + JSON.stringify(hay.slice(Math.max(0, vk - 40), vk + 200)) : ''));
                    }
                    missing = i; break;
                }
                at = k + probe.length; checked++;
            }
            const lastShown = squash(blocks.filter(b => squash(b)).pop()).slice(-40);
            assert(missing < 0 && hay.indexOf(lastShown) >= 0,
                tag + ': every block is in the PDF, in order (' + checked + ' blocks with text, ' + doc.numPages + ' pages)'
                + (missing >= 0 ? ' -- first missing is block ' + missing + ': ' + JSON.stringify(blocks[missing].slice(0, 60)) : ''));
            await page.emulateMediaType('screen');
            await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
        }
        // Source prints the source text: every line of the file, in order.
        {
            const tag = path.basename(file) + ', Source';
            await page.evaluate((m) => { setSourceDocExt('md'); handleCommand('view_set:mode:source'); loadMarkdownContent(m); }, md);
            await new Promise(r => setTimeout(r, 900));
            const prep = await page.evaluate(() => tzPreparePrint());
            await page.emulateMediaType('print');
            await new Promise(r => setTimeout(r, 300));
            const pdf = await page.pdf({ format: 'A4' });
            const doc = await pdfjs.getDocument({ data: new Uint8Array(pdf), isEvalSupported: false }).promise;
            let text = '';
            for (let i = 1; i <= doc.numPages; i++) text += (await (await doc.getPage(i)).getTextContent()).items.map(it => it.str).join('');
            try { await doc.cleanup(); } catch (e) { }
            // The PDF's text layer gives a no-break hyphen back as "-".
            const norm = (s) => squash(s).replace(/‑/g, '-');
            const hay = norm(text);
            const lines = md.replace(/\r\n/g, '\n').split('\n').map(l => norm(l).slice(0, 50)).filter(Boolean);
            const seen = {}; lines.forEach(l => { seen[l] = (seen[l] || 0) + 1; });
            let at = 0, missing = '';
            for (const l of lines) {
                if (seen[l] > 1) { if (hay.indexOf(l) < 0) { missing = l; break; } continue; }
                const k = hay.indexOf(l, at);
                if (k < 0) { missing = l; break; }
                at = k + l.length;
            }
            assert(!missing, tag + ': every line is in the PDF, in order (' + lines.length + ' lines, ' + doc.numPages + ' pages, ' + prep + ')' + (missing ? ' -- first missing: ' + JSON.stringify(missing) : ''));
            await page.emulateMediaType('screen');
            await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
            const left = await page.evaluate(() => ({ copy: !!document.getElementById('tzPrintSource'), cls: document.body.classList.contains('tz-print-source') }));
            assert(!left.copy && !left.cls, tag + ': after printing the copy is gone');
            await page.evaluate(() => handleCommand('view_set:mode:preview'));
        }
    }
});

// Print / Export PDF gets the whole document, in every layout. Headless.
//
// Chromium prints the layout on screen, and on screen the document lives inside one
// window-sized box -- a scroller in Scroll view, a sideways band of columns in Pages. With no
// print rules every print was a single sheet: a 134-page book printed its cover and nothing
// else (Ed, 2026-09-29). Printing is a listed Store feature.
//
// Under print media the document must flow down the page: the page as tall as the text, the
// last paragraph below the first rather than off to the right, no columns, no sidebar.
group('The printed page', { seconds: 150, width: 1400 }, async ({ page, ok: assert }) => {
    const md = Array.from({ length: 120 }, (_, i) => 'Paragraph ' + i + '. ' + 'The margin held the line where he had left off the night before. '.repeat(6)).join('\n\n');
    await page.evaluate((m) => loadMarkdownContent(m), md);
    await settled(page);

    const printed = async () => {
        await page.emulateMediaType('print');
        await sleep(200);
        const r = await page.evaluate(() => {
            const blocks = document.querySelectorAll('#editor .block');
            const first = blocks[0].getBoundingClientRect(), last = blocks[blocks.length - 1].getBoundingClientRect();
            const sb = document.getElementById('sidebar');
            return {
                doc: document.documentElement.scrollHeight,
                edH: document.getElementById('editor').scrollHeight,
                cols: getComputedStyle(document.getElementById('editor')).columnWidth,
                firstLeft: Math.round(first.left), lastLeft: Math.round(last.left),
                lastBelow: last.top > first.top,
                sidebar: !!sb && getComputedStyle(sb).display !== 'none'
            };
        });
        await page.emulateMediaType('screen');
        return r;
    };
    const check = (label, r) => {
        console.log('  ..   ' + label + ': ' + JSON.stringify(r));
        assert(r.doc >= r.edH && r.doc > 5000, label + ': the printed page is as tall as the document (' + r.doc + ' px), not one window');
        assert(r.lastBelow && Math.abs(r.lastLeft - r.firstLeft) < 50 && r.cols === 'auto',
            label + ': the last paragraph prints below the first, in one column');
        assert(!r.sidebar, label + ': the sidebar is not printed');
    };

    check('Preview, Scroll', await printed());
    await page.evaluate(() => handleCommand('view_set:mode:reader')); await sleep(800);
    await setLayout(page, 'pages'); await sleep(1500);
    assert(await page.evaluate(() => document.body.classList.contains('tz-pages')), 'control: 2-Col Pages is really paginated on screen');
    check('Reader, 2-Col Pages', await printed());
    // Printing must not leave the screen layout changed.
    const back = await page.evaluate(() => ({ paged: document.body.classList.contains('tz-pages'), cols: getComputedStyle(document.getElementById('editor')).columnWidth }));
    assert(back.paged && back.cols !== 'auto', 'after printing, the screen is paginated again (columns ' + back.cols + ')');

    // A long document: only part of it is in the page (virtualised scrolling, page windowing).
    // Print used to refuse; now the host asks tzPreparePrint for a whole copy and prints that.
    console.log('\n=== a long document prints whole ===');
    const fs = await import('fs');
    const big = fs.readFileSync(path.join(here, 'large-scroll-mixed.md'), 'utf8');
    for (const [label, layout] of [['Preview, Scroll (virtualised)', 'scroll'],
                                  ['Preview, 2-Col Pages (windowed)', 'pages']]) {
        await page.evaluate(() => handleCommand('view_set:mode:preview')); await setLayout(page, layout); await sleep(600);
        await page.evaluate((m) => loadMarkdownContent(m), big);
        await sleep(1500);
        const before = await page.evaluate(() => ({ total: DocumentModel.blocks.length, mounted: document.getElementById('editor').querySelectorAll('.block').length }));
        assert(before.mounted < before.total, label + ': control -- only part of the document is in the page (' + before.mounted + ' of ' + before.total + ')');
        const prep = await page.evaluate(() => tzPreparePrint());
        assert(prep === 'ok:' + before.total, label + ': a whole copy is made to print from (' + prep + ')');
        const onScreen = await page.evaluate(() => {
            const c = document.querySelector('#editor.tz-print-copy');
            return { live: getComputedStyle(document.getElementById('editor')).display !== 'none', copy: c ? getComputedStyle(c).display : null };
        });
        assert(onScreen.live && onScreen.copy === 'none', label + ': on screen nothing changes -- the live editor shows, the copy does not');
        await page.emulateMediaType('print');
        await sleep(300);
        const p = await page.evaluate(() => {
            const live = document.querySelector('#editor:not(.tz-print-copy)'), copy = document.querySelector('#editor.tz-print-copy');
            const blocks = copy.querySelectorAll('.block');
            const f = blocks[0].getBoundingClientRect(), l = blocks[blocks.length - 1].getBoundingClientRect();
            return { liveShown: getComputedStyle(live).display !== 'none', copyBlocks: blocks.length, lastBelow: l.top > f.top && l.height > 0,
                lastText: (blocks[blocks.length - 1].textContent || '').trim().slice(0, 40) };
        });
        assert(!p.liveShown && p.copyBlocks === before.total && p.lastBelow,
            label + ': in print the copy is what shows, every block, the last below the first (' + p.copyBlocks + ', last "' + p.lastText + '")');
        const pdf = await page.pdf({ format: 'A4' });
        // Counted by a PDF parser: Chromium compresses its object streams, so a text
        // search for page objects finds none.
        const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
        const doc = await pdfjs.getDocument({ data: new Uint8Array(pdf), isEvalSupported: false }).promise;
        const pages = doc.numPages;
        const lastPage = await doc.getPage(pages);
        const lastText = (await lastPage.getTextContent()).items.map(i => i.str).join(' ');
        try { await doc.cleanup(); } catch (e) {}
        console.log('  ..   ' + label + ': last printed page ends "' + lastText.trim().slice(-60) + '"');
        assert(pages > 60, label + ': the PDF has the whole document -- ' + pages + ' pages, not a window\'s worth');
        await page.emulateMediaType('screen');
        await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
        const after = await page.evaluate(() => ({ copies: document.querySelectorAll('.tz-print-copy').length, hidden: document.getElementById('editor').classList.contains('tz-print-live-hidden') }));
        assert(after.copies === 0 && !after.hidden, label + ': after printing the copy is gone and the editor is as it was');
    }
});

await finish();
