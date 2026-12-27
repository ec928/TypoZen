/**
 * A picture of every main surface, for a UI review: the whole window (WPF chrome and page,
 * not menus), drawn by the app itself on the hidden desktop (debug_capture), so nothing
 * appears on the user's screen. Not a test: it asserts nothing, and prints what it saw.
 *
 *   RUN_APP_E2E=1 TOUR_OUT=<folder> node tools/measure/ux-tour.mjs [step ...]
 *
 * Throwaway profile, so it shows what a new user meets (each document type's defaults).
 */
import fs from 'fs';
import path from 'path';
import { launchApp, appDir, profileFile, sleep } from '../../tests/app-harness.mjs';

if (process.env.RUN_APP_E2E !== '1') { console.log('skip: RUN_APP_E2E=1 to run'); process.exit(0); }
const hardStop = setTimeout(() => { console.error('over the 150 s budget'); process.exit(2); }, 150000);

const OUT = process.env.TOUR_OUT || path.join(appDir, 'obj', 'tour');
fs.mkdirSync(OUT, { recursive: true });
const BOOKS = path.join(process.env.OneDrive || '', 'Books');
const only = process.argv.slice(2);
const want = (s) => only.length === 0 || only.includes(s);

async function until(fn, ms, step) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        try { const v = await fn(); if (v) return v; } catch (e) { }
        await sleep(step || 100);
    }
    return null;
}

let app;
// The app draws its own window (debug_capture, --debug only): PrintWindow on the hidden
// desktop leaves every WPF pixel black.
async function shot(name) {
    const out = path.join(OUT, name + '.png');
    for (const f of [out, out + '.err']) try { fs.unlinkSync(f); } catch (e) { }
    await app.page.evaluate((p) => postMsg('debug_capture:' + p), out);
    let last = -1;
    const ok = await until(() => {
        if (fs.existsSync(out + '.err')) return 'err';
        if (!fs.existsSync(out)) return false;
        const s = fs.statSync(out).size;
        const stable = s > 0 && s === last; last = s; return stable;
    }, 10000, 200);
    if (ok === 'err') console.log('SHOT FAILED ' + name + ': ' + fs.readFileSync(out + '.err', 'utf8').split(/\r?\n/)[0]);
    else console.log((ok ? 'shot ' : 'NO SHOT ') + name);
}

async function pages() { return app.browser.pages(); }
async function editorReady(minBlocks) {
    return until(() => app.page.evaluate((n) => typeof DocumentModel !== 'undefined'
        && DocumentModel.blocks && DocumentModel.blocks.length >= n ? DocumentModel.blocks.length : 0, minBlocks || 1), 20000, 150);
}
async function open(p) {
    const t0 = Date.now();
    await app.page.evaluate((x) => postMsg('open_file_path:' + x), p);
    return t0;
}
const key = async (page, mods, k) => {
    for (const m of mods) await page.keyboard.down(m);
    await page.keyboard.press(k);
    for (const m of mods.slice().reverse()) await page.keyboard.up(m);
};

fs.writeFileSync(profileFile('settings.json'), JSON.stringify({ libraryFolder: BOOKS }), 'utf8');
try {
    app = await launchApp({});
    await editorReady(1);
    await sleep(800);
    if (want('first')) await shot('01-first-launch');

    const readme = path.join(appDir, 'README.md');
    let t = await open(readme);
    const n = await until(() => app.page.evaluate(() => DocumentModel.blocks.length > 100 ? DocumentModel.blocks.length : 0), 10000);
    console.log('README: ' + n + ' blocks after ' + (Date.now() - t) + ' ms');
    await sleep(600);
    if (want('doc')) await shot('02-readme-preview');

    if (want('select')) {
        // A real double-click on a word in a paragraph: the selection popup.
        const box = await app.page.evaluate(() => {
            const p = [...document.querySelectorAll('#editor .block')].find(b => /Whether you/.test(b.textContent));
            if (!p) return null;
            const r = p.getBoundingClientRect();
            return { x: r.left + 60, y: r.top + 10 };
        });
        if (box) {
            // CDP presses with clickCount 1 then 2: Puppeteer's clickCount alone is no real double-click.
            const cdp = await app.page.target().createCDPSession();
            for (let c = 1; c <= 2; c++) {
                await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: c });
                await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: c });
            }
            await sleep(500);
            console.log('after double-click: ' + JSON.stringify(await app.page.evaluate(() => {
                const pop = document.getElementById('selPop');
                return { sel: String(window.getSelection()), pop: !!pop && getComputedStyle(pop).display !== 'none' && !pop.hidden };
            })));
            await shot('03-selection-popup');
        }
        await app.page.mouse.click(5, 5);
    }

    if (want('sidebar')) {
        await key(app.page, ['Alt'], 's');
        await sleep(400);
        await app.page.keyboard.type('reader');
        await sleep(2600);
        await shot('04-search-sidebar');
        await key(app.page, ['Alt'], '\\');
        await sleep(300);
    }

    if (want('source')) {
        await app.page.evaluate(() => handleCommand('view_set:mode:source'));
        await sleep(800);
        await shot('05-readme-source');
        await app.page.evaluate(() => handleCommand('view_set:mode:preview'));
        await sleep(400);
    }

    if (want('book')) {
        const book = path.join(BOOKS, 'Dune', '11 Children of Dune - Frank Herbert o.epub');
        const before = await app.page.evaluate(() => DocumentModel.blocks.length);
        t = await open(book);
        const b = await until(() => app.page.evaluate((n) => DocumentModel.blocks.length !== n && DocumentModel.blocks.length > 200
            ? DocumentModel.blocks.length : 0, before), 20000, 100);
        console.log('book: ' + b + ' blocks after ' + (Date.now() - t) + ' ms');
        await sleep(1800);
        await shot('07-epub');
    }

    if (want('pdf')) {
        const pdf = path.join(BOOKS, '148. Neal Asher - Collection', 'Short Stories', 'Neal Asher - Black Rat.pdf');
        t = await open(pdf);
        const ok = await until(async () => {
            for (const p of await pages()) if (await p.evaluate(() => !!(window.__tzPdfSurface && window.__tzPdfShown)).catch(() => false)) return true;
            return false;
        }, 15000, 200);
        console.log('pdf shown: ' + !!ok + ' after ' + (Date.now() - t) + ' ms');
        await sleep(1500);
        await shot('08-pdf');
    }

    if (want('library')) {
        await key(app.page, ['Control'], 'l');
        const lib = await until(async () => { for (const p of await pages()) if (/library\.html/.test(p.url())) return p; return null; }, 8000, 150);
        if (lib) await until(() => lib.evaluate(() => document.getElementById('scan').hidden && document.querySelectorAll('.tile').length > 20), 30000, 250);
        await sleep(800);
        await shot('09-library');
    }

    if (want('new')) {
        await key(app.page, ['Control'], 'n');
        await sleep(1200);
        await shot('10-new-tab');
    }
} catch (e) {
    console.error('tour stopped: ' + (e && e.stack || e));
} finally {
    if (app) await app.close();
    clearTimeout(hardStop);
}
console.log('pictures in ' + OUT);
