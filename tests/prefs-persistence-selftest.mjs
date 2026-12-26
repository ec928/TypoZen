/**
 * What the page remembers (js/modules/02f-preferences.js), saved and put back.
 *
 * Guards: the app must be told even when the browser's own store is full or off (until it was,
 * a large document silently stopped every setting being saved); no document text goes with it;
 * and everything in the list comes back as it was -- the Marks tab used not to.
 *
 *   node tests/prefs-persistence-selftest.mjs
 */
import './shared-rules.mjs';
import fs from 'fs';
import path from 'path';
import { appDir } from './engine-source.mjs';

let failed = 0;
const check = (ok, what, got) => {
    console.log((ok ? '  OK   ' : '  FAIL ') + what + (ok || got === undefined ? '' : ' -- got ' + JSON.stringify(got)));
    if (!ok) failed++;
};

const text = fs.readFileSync(path.join(appDir, 'js/modules/02f-preferences.js'), 'utf8');
const from = text.indexOf('        const PAGE_PREFS = ['), to = text.indexOf('// --- Table Popover');
if (from < 0 || to < 0) throw new Error('the list of page settings has moved');

/** A page with just enough in it for the settings code. `store` is its localStorage. */
function page(store) {
    const posted = [];
    const list = (on) => { const s = new Set(on); return { contains: c => s.has(c), toggle: (c, v) => (v ? s.add(c) : s.delete(c)) }; };
    const boxes = { findMatchCase: { checked: false }, findWholeWord: { checked: false }, sidebarSearchInput: { value: '' } };
    const w = {
        state: { mode: 'wysiwyg', themeIndex: 0, themeName: '', margin: 'narrow' }, isRestoring: false, tab: 'outline',
        sidebar: { classList: list([]) }, editor: { classList: list([]) }, sourceEditor: { value: '' },
        _searchHistory: [], SEARCH_HISTORY_MAX: 8, _lastSearchQuery: '',
        document: { getElementById: id => boxes[id] || null, querySelector: () => ({ getAttribute: () => w.tab }) },
        tzKeep: (k, v) => tzMayFail('full', () => store.setItem(k, v)), setLayout: to => Object.assign(w.state, to), postMsg: m => posted.push(m),
        setSearchHistory: v => { w._searchHistory = v; }, getMarkdownContent: () => 'PRIVATE TEXT',
        setMargin: m => { w.state.margin = m || 'narrow'; }, applyTheme() {}, scheduleSavePreferences() {},
        syncSearchOptionButtons() {}, setEditorEditable() {}, syncModeSurface() {}, postViewState() {}, currentViewState() {},
        postViewFlags() {}, postSidebarState() {}, updateStatsNow() {}, updateOutline() {}, boxes
    };
    w.window = { allThemes: [{ Name: 'Dark' }, { Name: 'Gruvbox' }], switchTab: t => { w.tab = t; } };
    const scope = new Proxy(w, { has: (o, k) => k in o, get: (o, k) => (k === Symbol.unscopables ? undefined : o[k]) });
    const api = new Function('scope', 'with (scope) {\n' + text.slice(from, to) + '\nreturn { savePreferences, applySavedPrefs }; }')(scope);
    return { ...w, w, posted, ...api, saved: () => JSON.parse((posted.find(m => m.startsWith('save_prefs:')) || 'save_prefs:null').slice(11)) };
}
const store = (limit = Infinity) => ({ kept: {}, setItem(k, v) { if (v.length > limit) throw new Error('QuotaExceededError'); this.kept[k] = v; } });

const s = store(), a = page(s);
Object.assign(a.w.state, { mode: 'source', focusMode: true, typewriterMode: true, themeIndex: 1, themeName: 'Gruvbox', margin: 'wide' });
a.w.sidebar.classList.toggle('collapsed', true);
a.w._searchHistory = ['one', 'two'];
a.w._lastSearchQuery = 'two';
a.boxes.findMatchCase.checked = a.boxes.findWholeWord.checked = true;
a.w.tab = 'marks';
a.savePreferences(true);
const sent = a.saved(), kept = JSON.parse(s.kept.typozen_prefs);
check(!!sent && sent.mode === 'source' && sent.sidebarTab === 'marks', 'the app is told', sent);
check(!JSON.stringify([sent, kept]).includes('PRIVATE'), 'no document text goes with it, to the app or the browser store');
check(kept.themeName === 'Gruvbox' && kept.margin === 'wide', 'the first paint\'s theme and margins are kept in the page', kept);
check(sent && !('themeName' in sent) && !('margin' in sent), 'and not sent: the app owns the look');

for (const [what, st] of [['full', store(10)], ['off', store(-1)]]) {
    const p = page(st);
    p.savePreferences(true);
    check(!!p.saved(), 'the app is told with the browser store ' + what);
}

const b = page(store());
b.applySavedPrefs(kept);
b.savePreferences(true);
check(JSON.stringify(b.saved()) === JSON.stringify(sent), 'everything comes back as it was saved', b.saved());
check(b.w.state.themeName === 'Gruvbox' && b.w.state.themeIndex === 1 && b.w.state.margin === 'wide', 'the look too');

const c = page(store());
c.w.sidebar.classList.toggle('collapsed', true);
c.applySavedPrefs({});
check(c.w.sidebar.classList.contains('collapsed') && c.w.state.mode === 'wysiwyg' && c.w.tab === 'outline',
    'nothing saved: the defaults, and a closed sidebar stays closed');

if (failed) { console.error('PREFS PERSISTENCE SELFTEST FAILED'); process.exit(1); }
console.log('PREFS PERSISTENCE SELFTEST PASSED');
