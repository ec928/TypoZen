/**
 * The Library's "Get missing covers": shown only while there are online-only ePubs nothing has
 * been read from; says what it will download; reads each, and gives the space back except for a
 * book marked "Always keep on this device"; and stops, saying so, when books will not download.
 *
 * "Online-only" is the Offline attribute, as in library-keeps-app. Copies in the throwaway profile.
 *   RUN_APP_E2E=1 node tests/library-covers-app.mjs
 *   TZ_LIBRARY_PNG=C:\some\library.png   also draws the page with the button
 */
import fs from 'fs';
import path from 'path';
import { execFileSync, spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { launchApp, profileFile, sleep } from './app-harness.mjs';

if (process.env.RUN_APP_E2E !== '1') { console.log('skip: RUN_APP_E2E=1 to run'); process.exit(0); }
const hardStop = setTimeout(() => { console.error('  FAIL over the 60 s budget'); process.exit(2); }, 60000);
const HERE = path.dirname(fileURLToPath(import.meta.url));
let passed = 0, failed = 0;
const assert = (c, m) => { if (c) { passed++; console.log('  OK   ' + m); } else { failed++; console.error('  FAIL ' + m); } };
async function until(fn, ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch (e) { } await sleep(80); }
    return null;
}

const DIR = profileFile('books-c'), COVERS = profileFile('library_covers'), LIST = profileFile('library.json');
const wipe = () => { for (const p of [DIR, COVERS, LIST]) fs.rmSync(p, { recursive: true, force: true }); };
wipe();
fs.mkdirSync(DIR);
const BOOKS = { 'one.epub': '7-Dune - Frank Herbert.epub', 'two.epub': 'Matter - Iain M. Banks.epub', 'three.epub': 'jane-austen_pride-and-prejudice.epub' };
for (const [to, from] of Object.entries(BOOKS)) {
    fs.copyFileSync(path.join(HERE, from), path.join(DIR, to));
    execFileSync('attrib.exe', to === 'three.epub' ? ['+O', '+P', '-U', path.join(DIR, to)] : ['+O', '-P', '-U', path.join(DIR, to)]);
}
const attrs = (name) => +execFileSync('powershell.exe', ['-NoProfile', '-Command', "[int][IO.File]::GetAttributes('" + path.join(DIR, name).replace(/'/g, "''") + "')"], { encoding: 'utf8' });
const list = () => JSON.parse(fs.readFileSync(LIST, 'utf8')).books;
const doc = profileFile('covers.md');
fs.writeFileSync(doc, '# Covers\n\nA document.\n', 'utf8');
fs.writeFileSync(profileFile('settings.json'), JSON.stringify({ libraryFolder: DIR }), 'utf8');
fs.rmSync(profileFile('window_state.json'), { force: true });

let app, lib, lock;
const press = async (words) => until(async () => {
    await app.eval((w) => { window.__tzMenu = undefined; window.chrome.webview.postMessage('debug_menu:prompt_press:' + w); }, words);
    const r = await until(() => app.eval(() => window.__tzMenu), 1500);
    return r && r.prompt !== 'missing' ? r.prompt : null;
}, 6000);
const button = () => lib.evaluate(() => { const b = document.getElementById('getCovers'); return b.hidden ? null : b.title; });

try {
    app = await launchApp({ file: doc });
    await app.page.keyboard.down('Control'); await app.page.keyboard.press('l'); await app.page.keyboard.up('Control');
    lib = await until(async () => { for (const p of await app.browser.pages()) if (/library\.html/.test(p.url())) return p; }, 8000);
    const offer = await until(button, 8000);
    assert(/^3 ePubs are online-only/.test(offer || ''), 'three unread books: the button is there (' + offer + ')');
    if (process.env.TZ_LIBRARY_PNG) await lib.screenshot({ path: process.env.TZ_LIBRARY_PNG });

    console.log('\n=== they will not download ===');
    lock = spawn('powershell.exe', ['-NoProfile', '-Command', "$h = Get-ChildItem -LiteralPath '" + DIR.replace(/'/g, "''")
        + "' | ForEach-Object { [IO.File]::Open($_.FullName, 'Open', 'Read', 'None') }; 'held'; Start-Sleep 30"], { stdio: ['ignore', 'pipe', 'ignore'] });
    await new Promise((ok) => lock.stdout.once('data', ok));
    await lib.click('#getCovers');
    assert(await press('Get covers') === 'Get missing covers', 'it asks first');
    assert(await press('OK') === 'Get missing covers', 'it gives up, and says so');
    lock.kill(); lock = null;
    assert(!!(await until(button, 3000)) && list().every(b => !b.cover && b.mtime > 0), 'nothing lost, and the button is still offered');

    console.log('\n=== cancelled ===');
    await lib.click('#getCovers');
    await press('Cancel');
    await sleep(400);
    assert(!!(await button()) && list().every(b => !b.cover), 'Cancel downloads nothing');

    console.log('\n=== fetched ===');
    await sleep(500);
    await lib.click('#getCovers');
    await press('Get covers');
    const done = await until(() => list().every(b => b.cover && b.read) && list(), 15000);
    assert(!!done && done.length === 3 && done.every(b => fs.existsSync(path.join(COVERS, b.cover))),
        'every book read, with its cover: ' + (done || list()).map(b => b.title).join(', '));
    assert(!!(await until(async () => !(await button()), 4000)), 'and the button has gone');
    const imgs = await until(() => lib.evaluate(() => { const n = Array.from(document.images).filter(i => i.naturalWidth > 0).length; return n >= 3 ? n : null; }), 4000);
    assert(!!imgs, 'the page draws them (' + imgs + ')');
    const a = attrs('one.epub'), b = attrs('two.epub'), c = attrs('three.epub');
    assert((a & 0x100000) && (b & 0x100000), 'the space is given back');
    assert((c & 0x80000) && !(c & 0x100000), 'except for the one marked to be kept');
} catch (e) {
    failed++;
    console.error('  FAIL ' + (e && e.stack || e));
} finally {
    if (lock) lock.kill();
    if (app) await app.close();
    wipe();
    clearTimeout(hardStop);
}
console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
