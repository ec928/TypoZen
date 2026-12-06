/**
 * Each underlined letter is used once in its menu (README, Keyboard): the menu bar's own
 * items, and the items of every menu and submenu in TypoZen.xaml, have no two access keys
 * alike, so pressing the letter runs the item instead of cycling between two.
 *
 * Menus filled in code (Format, Theme, voices, recent files) are not in the XAML and not
 * checked here.
 *
 *   node tests/menu-access-keys-selftest.mjs
 *   node tests/menu-access-keys-selftest.mjs --control   (proves a clash is caught)
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let xaml = fs.readFileSync(path.join(__dirname, '..', 'TypoZen.xaml'), 'utf8');
if (process.argv.includes('--control')) {
    // The clash the 2026-12-06 View menu nearly had: Fullscreen on L beside Layout.
    xaml = xaml.replace('Header="Fullscree_n"', 'Header="Fu_llscreen"');
}

function accessKey(header) {
    if (!header) return null;
    const s = header.replace(/__/g, '');
    const i = s.indexOf('_');
    return i >= 0 && i + 1 < s.length ? s[i + 1].toLowerCase() : null;
}

const doc = new JSDOM(xaml, { contentType: 'text/xml' }).window.document;
const err = doc.querySelector('parsererror');
let failed = 0, menus = 0;
if (err) { console.error('FAIL TypoZen.xaml does not parse: ' + err.textContent.slice(0, 200)); failed++; }

// Every element whose children include MenuItems is a menu: Menu itself, and each MenuItem.
const parents = [...doc.getElementsByTagName('*')].filter(el =>
    [...el.children].some(c => c.localName === 'MenuItem'));
for (const p of parents) {
    const seen = new Map();
    menus++;
    for (const c of p.children) {
        if (c.localName !== 'MenuItem') continue;
        const k = accessKey(c.getAttribute('Header'));
        if (!k) continue;
        const name = c.getAttribute('x:Name') || c.getAttribute('Header');
        if (seen.has(k)) {
            failed++;
            console.error('FAIL ' + (p.getAttribute('Header') || p.getAttribute('x:Name') || p.localName)
                + ': "' + k + '" is the key of both ' + seen.get(k) + ' and ' + name);
        } else seen.set(k, name);
    }
}
console.log('menus checked: ' + menus);
if (menus < 10) { console.error('FAIL premise: fewer than ten menus found'); failed++; }
console.log(failed ? 'MENU ACCESS KEYS FAILED' : 'MENU ACCESS KEYS PASSED');
process.exit(failed ? 1 : 0);
