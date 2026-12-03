/**
 * The Library tab in the real app (docs/internal/library-design.md, slice 1).
 *
 * Driven by gestures on a hidden desktop, in a throwaway profile pointed at a real books
 * folder (LIBRARY_DIR, default %OneDrive%\Books -- Ed's library is the test bed, it has
 * every metadata fault the design lists). Read-only: the folder is never written.
 *
 *   Ctrl+L in the editor -> the Library page comes up, scans, shows Authors with covers
 *   click an author -> author page with series sections; Series / Books views
 *   click a book -> it opens in the editor (ePub), then a PDF
 *   Ctrl+L again -> back on the Library where it was left
 *   close the window and start again -> the Library tab is restored, warm scan
 *   Ctrl+W on the Library -> the tab and its page go
 *
 *   RUN_APP_E2E=1 node tests/library-app.mjs
 */
import fs from 'fs';
import path from 'path';
import { launchApp, profileFile, sleep } from './app-harness.mjs';

if (process.env.RUN_APP_E2E !== '1') { console.log('skip: RUN_APP_E2E=1 to run'); process.exit(0); }
const hardStop = setTimeout(() => { console.error('  FAIL over the 120 s budget'); process.exit(2); }, 120000);

const LIB = process.env.LIBRARY_DIR || path.join(process.env.OneDrive || '', 'Books');
if (!fs.existsSync(LIB)) { console.error('  FAIL no library folder: ' + LIB); process.exit(1); }

let passed = 0, failed = 0;
const assert = (c, m) => { if (c) { passed++; console.log('  OK   ' + m); } else { failed++; console.error('  FAIL ' + m); } };
const info = (m) => console.log('  ..   ' + m);

async function until(fn, ms, step) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        try { const v = await fn(); if (v) return v; } catch (e) { }
        await sleep(step || 100);
    }
    return null;
}

async function libraryPage(app, ms) {
    return until(async () => {
        for (const p of await app.browser.pages()) if (/library\.html/.test(p.url())) return p;
        return null;
    }, ms || 8000, 150);
}

const ctrl = async (page, key) => {
    await page.keyboard.down('Control');
    await page.keyboard.press(key);
    await page.keyboard.up('Control');
};

const doc = profileFile('library-start.md');
fs.writeFileSync(doc, '# Library start\n\nA document to come back to.\n', 'utf8');
fs.writeFileSync(profileFile('settings.json'), JSON.stringify({ libraryFolder: LIB }), 'utf8');

let app;
try {
    console.log('=== Ctrl+L opens the Library and it fills ===');
    app = await launchApp({ file: doc });
    const t0 = Date.now();
    await ctrl(app.page, 'l');
    let lib = await libraryPage(app, 8000);
    assert(!!lib, 'Ctrl+L in the editor brought up the Library page');
    if (!lib) throw new Error('no library page');
    const firstTile = await until(() => lib.evaluate(() => document.querySelectorAll('.tile').length), 15000);
    info('first tiles after ' + (Date.now() - t0) + ' ms');
    const done = await until(() => lib.evaluate(() => {
        const s = document.getElementById('scan');
        return s.hidden && document.querySelectorAll('.tile.author').length > 20;
    }), 30000, 200);
    info('scan finished after ' + (Date.now() - t0) + ' ms');
    assert(firstTile && done, 'Authors view filled and the scan finished');

    const look = await lib.evaluate(() => {
        const cs = getComputedStyle(document.documentElement);
        const imgs = [...document.querySelectorAll('img')];
        return {
            authors: document.querySelectorAll('.tile.author').length,
            bg: cs.getPropertyValue('--bg').trim(),
            imgs: imgs.length,
            loaded: imgs.filter(i => i.complete && i.naturalWidth > 0).length,
            broken: imgs.filter(i => i.complete && i.naturalWidth === 0).length,
            names: [...document.querySelectorAll('.tile.author .name')].map(n => n.textContent).slice(0, 400),
            visible: document.visibilityState,
            heading: !!document.querySelector('.head'),
            crumbs: !!document.getElementById('crumbs'),
            backShown: !document.getElementById('back').hidden,
            width: innerWidth
        };
    });
    info(look.authors + ' authors; images ' + look.loaded + ' loaded / ' + look.broken + ' broken of ' + look.imgs + '; --bg ' + look.bg);
    assert(look.bg.length > 0, 'the host pushed its theme');
    assert(look.broken === 0, 'no cover image failed to load');
    assert(look.visible === 'visible', 'the Library page is the one on screen');
    // Each thing said once (Ed, 2026-12-03): the selected view names the page.
    assert(!look.heading && !look.crumbs, 'a top view has no heading and no breadcrumb');
    assert(!look.backShown, 'Back is hidden when there is nowhere to go back to');
    const ham = look.names.find(n => /Hamilton/.test(n));
    info('Hamilton tile: ' + ham);

    console.log('\n=== drill down and switch views ===');
    await lib.click('.tile.author[title*="Hamilton"]');
    const authorPage = await until(() => lib.evaluate(() => {
        const h = document.querySelector('.head h1');
        return h && /Hamilton/.test(h.textContent) ? {
            sections: [...document.querySelectorAll('.section h2')].map(x => x.firstChild.textContent),
            back: !document.getElementById('back').hidden
        } : null;
    }), 3000);
    info('Hamilton sections: ' + (authorPage ? authorPage.sections.join(' | ') : '-'));
    assert(authorPage && authorPage.sections.length > 1, 'author page shows series sections');
    assert(authorPage && authorPage.back, 'Back shows on the author page');
    for (const v of ['series', 'books', 'authors']) {
        await lib.click('#views [data-view="' + v + '"]');
        const n = await until(() => lib.evaluate((v) => {
            const sel = v === 'series' ? '.tile.series' : v === 'books' ? '.tile.book' : '.tile.author';
            return document.querySelectorAll(sel).length;
        }, v), 3000);
        info(v + ': ' + n + ' tiles');
        assert(n > 0, v + ' view shows tiles');
    }

    console.log('\n=== Play opens an ePub, Ctrl+L comes back ===');
    await lib.click('#views [data-view="books"]');
    await sleep(200);
    const epubTitle = await lib.evaluate(() => {
        const t = [...document.querySelectorAll('.tile.book')].find(x => /Pandora/i.test(x.title)) || document.querySelector('.tile.book');
        t.scrollIntoView({ block: 'center' });
        t.setAttribute('data-probe', '1');
        return t.title;
    });
    await lib.click('.tile.book[data-probe="1"]');
    const opened = await until(() => app.page.evaluate(() =>
        typeof DocumentModel !== 'undefined' && DocumentModel.blocks && DocumentModel.blocks.length > 50
            ? DocumentModel.blocks.length : 0), 20000, 200);
    info('played "' + epubTitle + '": editor holds ' + opened + ' blocks');
    assert(opened > 50, 'clicking a book tile opened the book in the editor');
    const hidden = await lib.evaluate(() => document.visibilityState);
    assert(hidden === 'hidden', 'the Library page is hidden while the book is shown (' + hidden + ')');
    // The page cannot see the tab strip; the saved session can. Play must open the book in
    // a tab of its own, never in the Library's (a tab with no file looks like an empty
    // Untitled to the open path).
    const tabsAfterPlay = await until(() => {
        const s = fs.readFileSync(profileFile('tabs_session.txt'), 'utf8');
        return /kind=library/.test(s) && /kind=book/.test(s) ? s : null;
    }, 5000, 200);
    assert(!!tabsAfterPlay, 'after Play the Library tab is still there beside the book');

    await ctrl(app.page, 'l');
    const back = await until(() => lib.evaluate(() => document.visibilityState === 'visible'
        && document.querySelector('#views [data-view="books"]').getAttribute('aria-selected') === 'true'), 4000);
    assert(back, 'Ctrl+L from the book shows the Library again, still on Books');
    // The book opened in its own layout and theme (ePub defaults: 2 columns, Rosé Pine
    // Dawn); the Library must not take either (Ed, 2026-12-03).
    // The window resize reaches the page a moment later: wait for it, up to 2 s.
    const readAfter = () => lib.evaluate(() => ({
        bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(),
        width: innerWidth
    }));
    const after = (await until(async () => { const a = await readAfter(); return a.width === look.width ? a : null; }, 2000, 100))
        || await readAfter();
    info('Library before the book: --bg ' + look.bg + ', ' + look.width + ' px wide; after: ' + after.bg + ', ' + after.width + ' px');
    assert(after.bg === look.bg, 'the Library kept its own theme after a book in another theme');
    assert(after.width === look.width, 'the Library kept its own window width after a 2-column book');
    if (after.width !== look.width && fs.existsSync(profileFile('perf.log')))
        for (const l of fs.readFileSync(profileFile('perf.log'), 'utf8').split(/\r?\n/))
            if (/library chrome|window geometry|tab switch: begin/.test(l)) info('perf: ' + l.trim());

    console.log('\n=== Play a PDF ===');
    const pdfTitle = await lib.evaluate(() => {
        const t = [...document.querySelectorAll('.tile.book')].find(x => x.querySelector('.gen .k') && x.querySelector('.gen .k').textContent === 'PDF');
        if (!t) return null;
        t.scrollIntoView({ block: 'center' });
        t.setAttribute('data-probe', '2');
        return t.title;
    });
    if (pdfTitle) {
        await lib.click('.tile.book[data-probe="2"]');
        const pdf = await until(async () => {
            for (const p of await app.browser.pages()) {
                const ok = await p.evaluate(() => !!(window.__tzPdfSurface && window.__tzPdfShown)).catch(() => false);
                if (ok) return true;
            }
            return false;
        }, 20000, 250);
        info('played "' + pdfTitle + '"');
        assert(pdf, 'clicking a PDF tile opened it in the PDF reader');
    } else assert(false, 'found a PDF tile to play');

    console.log('\n=== restart restores the Library tab ===');
    await ctrl(app.page, 'l');
    await until(() => lib.evaluate(() => document.visibilityState === 'visible'), 4000);
    const session0 = fs.readFileSync(profileFile('tabs_session.txt'), 'utf8');
    assert(/kind=library/.test(session0), 'the session records the Library tab');
    const exited = await app.closeGracefully(10000);
    assert(exited, 'the window closed on its own');
    app = null;
    await sleep(600);
    app = await launchApp({});
    const t1 = Date.now();
    lib = await libraryPage(app, 10000);
    assert(!!lib, 'the Library page came back at launch');
    if (lib) {
        const warm = await until(() => lib.evaluate(() => document.getElementById('scan').hidden
            && document.querySelectorAll('.tile').length > 20), 10000, 100);
        info('warm Library ready after ' + (Date.now() - t1) + ' ms from attach');
        assert(warm, 'restored Library shows the books');
        const tabs = await until(() => lib.evaluate(() => document.visibilityState === 'visible'), 2000);
        assert(tabs, 'and it is the tab on screen');

        console.log('\n=== Ctrl+W closes the Library ===');
        await ctrl(lib, 'w');
        const gone = await until(async () => !(await libraryPage(app, 200)), 5000, 200);
        assert(gone, 'Ctrl+W in the Library closed the tab and dropped its page');
    }
} catch (e) {
    failed++;
    console.error('  FAIL ' + (e && e.stack || e));
} finally {
    if (app) await app.close();
    clearTimeout(hardStop);
}
console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
