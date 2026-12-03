/**
 * Search mode keeps Up/Down after the sidebar and the Find bar are both closed.
 * The notice is the warning, and Clear search is the way out.
 *
 *   node tests/search-mode-notice-browser.mjs
 */
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';
import { settled } from './settle.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.join(__dirname, '..');

let passed = 0, failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log('  OK   ' + msg); }
    else { failed++; console.error('  FAIL ' + msg); }
}

async function notice(page) {
    return page.evaluate(() => {
        const el = document.getElementById('searchModeNotice');
        const text = document.getElementById('searchModeNoticeText');
        const bar = document.getElementById('findBar');
        const side = document.getElementById('sidebar');
        const cs = el ? getComputedStyle(el) : null;
        return {
            hidden: !el || !!el.hidden,
            display: cs ? cs.display : '',
            text: text ? text.textContent : '',
            matches: (findState.matches && findState.matches.length) || 0,
            findOpen: !!(bar && bar.classList.contains('open')),
            sidebarCollapsed: !!(side && side.classList.contains('collapsed')),
            sideValue: (document.getElementById('sidebarSearchInput') || {}).value || '',
            findValue: (document.getElementById('findInput') || {}).value || '',
            mode: state.mode,
            paged: !!(state.pageAdvance && typeof isPaginatedLayout === 'function' && isPaginatedLayout())
        };
    });
}

async function main() {
    const deadline = setTimeout(() => {
        console.error('FAIL budget 40s');
        process.exit(1);
    }, 40000);
    const browser = await puppeteer.launch({ headless: 'new' });
    try {
        const page = await browser.newPage();
        await page.setViewport({ width: 1100, height: 800 });
        page.on('pageerror', e => { failed++; console.error('  FAIL page threw: ' + e.message); });

        const url = 'file:///' + path.join(appDir, 'TypoZen_Template.html').replace(/\\/g, '/');
        await page.goto(url, { waitUntil: 'load' });
        await page.waitForFunction(() => typeof handleCommand === 'function' && typeof runFind === 'function', { timeout: 15000 });

        await page.evaluate(() => loadMarkdownContent('alpha one\nbeta\nalpha two\n'));
        await settled(page);

        let n = await notice(page);
        assert(n.hidden && n.display === 'none', 'no notice before a search (' + n.display + ')');

        await page.evaluate(() => runFind('zzzz-no-such', false, { navigate: false }));
        await settled(page);
        n = await notice(page);
        assert(n.matches === 0 && n.hidden, 'a query with no hits is not search mode');

        // The ZenSeek path: query filled, sidebar shut, Find bar hidden, matches live.
        await page.evaluate(() => {
            document.getElementById('sidebarSearchInput').value = 'alpha';
            document.getElementById('findInput').value = 'alpha';
            document.getElementById('sidebar').classList.add('collapsed');
            runFind('alpha', false, { navigate: false });
            hideFindBarChrome();
        });
        await settled(page);
        n = await notice(page);
        assert(n.matches === 2, 'two hits (' + n.matches + ')');
        assert(n.sidebarCollapsed && !n.findOpen, 'sidebar shut and Find bar closed');
        assert(!n.hidden && n.display === 'flex', 'notice is on screen (hidden=' + n.hidden + ' display=' + n.display + ')');
        assert(n.text.indexOf('Up and Down step through matches') >= 0, 'Preview names the keys (' + n.text + ')');
        assert(n.text.indexOf('1/2') >= 0, 'notice shows which hit (' + n.text + ')');
        assert(!n.paged ? n.text.indexOf('Left and Right') < 0 : true,
            'scroll Preview does not claim Left and Right page (' + n.text + ')');

        await page.evaluate(() => handleCommand('view_set:mode:reader'));
        await settled(page);
        n = await notice(page);
        assert(n.mode === 'reader' && n.paged, 'Reader is paginated');
        assert(!n.hidden && n.text.indexOf('Up and Down step through matches') >= 0
            && n.text.indexOf('Left and Right turn the page') >= 0,
            'Reader names both key changes (' + n.text + ')');

        await page.evaluate(() => handleCommand('view_set:mode:source'));
        await settled(page);
        n = await notice(page);
        assert(n.mode === 'source' && !n.hidden, 'Source still shows that search mode is on');
        assert(n.text.indexOf('Up and Down') < 0 && n.text.indexOf('Search mode') === 0,
            'Source does not claim arrows step matches (' + n.text + ')');

        await page.evaluate(() => handleCommand('view_set:mode:preview'));
        await settled(page);
        // A caret in "be|ta" before Clear search. In 0.20.2 Clear put it at the start of
        // the reading line, so the next letter went somewhere the reader was not.
        const betaPt = await page.evaluate(() => {
            const b = Array.from(editor.querySelectorAll('.block')).find(x => x.textContent === 'beta');
            const t = document.createTreeWalker(b, NodeFilter.SHOW_TEXT).nextNode();
            const r = document.createRange(); r.setStart(t, 2); r.collapse(true);
            const q = r.getBoundingClientRect();
            return { x: q.left + 1, y: q.top + q.height / 2 };
        });
        await page.mouse.click(betaPt.x, betaPt.y);
        await settled(page);
        await page.click('#searchModeNoticeClear');
        await settled(page);
        await page.keyboard.type('Q');
        const typed = await page.evaluate(() => getMarkdownContent(false));
        assert(/^alpha one\nbeQta\nalpha two/.test(typed),
            'Clear search keeps the caret where it was (' + JSON.stringify(typed) + ')');
        await page.keyboard.press('Backspace');
        n = await notice(page);
        assert(n.matches === 0 && n.hidden, 'Clear search leaves search mode');
        assert(n.sideValue === '' && n.findValue === '',
            'both query fields are empty (' + JSON.stringify(n.sideValue) + ' / ' + JSON.stringify(n.findValue) + ')');

        const after = await page.evaluate(() => {
            const ed = document.getElementById('editor');
            ed.focus();
            const before = findState.index;
            ed.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
            return { before: before, after: findState.index, matches: findState.matches.length };
        });
        assert(after.matches === 0 && after.after === after.before,
            'Down after clearing does not step a hit (' + after.before + ' -> ' + after.after + ')');

        // ---- Inside TypoZen: the status bar says it, not a notice over the text ----
        // (Ed, 2026-12-02.) The page sends the line to the host; its own notice only stands
        // in while the host reports the status bar is not on screen.
        const posts = () => page.evaluate(() => window.__posted.slice());
        await page.evaluate(() => {
            window.__posted = [];
            window.postMsg = (m) => { window.__posted.push(String(m)); };
            handleCommand('statusbar_shown:1');
            document.getElementById('sidebarSearchInput').value = 'alpha';
            document.getElementById('findInput').value = 'alpha';
            runFind('alpha', false, { navigate: false });
            hideFindBarChrome();
        });
        await settled(page);
        n = await notice(page);
        let sent = (await posts()).filter(m => m.startsWith('search_mode:'));
        assert(n.matches === 2 && n.hidden, 'status bar up: no notice on the page (hidden=' + n.hidden + ')');
        assert(sent.length > 0 && sent[sent.length - 1] === 'search_mode:Search mode 1/2 · Up and Down step through matches',
            'the line goes to the status bar (' + JSON.stringify(sent[sent.length - 1]) + ')');

        const before = sent.length;
        await page.evaluate(() => { syncSearchModeNotice(); syncSearchModeNotice(); });
        sent = (await posts()).filter(m => m.startsWith('search_mode:'));
        assert(sent.length === before, 'an unchanged line is not sent again (' + before + ' -> ' + sent.length + ')');

        await page.evaluate(() => findStep(1));
        await settled(page);
        sent = (await posts()).filter(m => m.startsWith('search_mode:'));
        assert(/^search_mode:Search mode 2\/2 /.test(sent[sent.length - 1] || ''),
            'stepping to the next hit updates the status bar (' + JSON.stringify(sent[sent.length - 1]) + ')');

        await page.evaluate(() => handleCommand('statusbar_shown:0'));
        await settled(page);
        n = await notice(page);
        const box = await page.evaluate(() => {
            const r = document.getElementById('searchModeNotice').getBoundingClientRect();
            return { top: r.top, bottom: r.bottom, right: r.right, vw: innerWidth, vh: innerHeight };
        });
        assert(!n.hidden && n.display === 'flex', 'status bar hidden: the page stands in with its notice');
        assert(box.top > box.vh / 2 && box.right > box.vw - 40,
            'the stand-in sits in the bottom corner, not over the top of the text (' + JSON.stringify(box) + ')');

        await page.evaluate(() => handleCommand('statusbar_shown:1'));
        n = await notice(page);
        assert(n.hidden, 'status bar back: the page notice goes again');

        // Clear search from the status bar (cmd:clear_search) keeps the caret, like the button.
        const betaPt2 = await page.evaluate(() => {
            const b = Array.from(editor.querySelectorAll('.block')).find(x => x.textContent === 'beta');
            const t = document.createTreeWalker(b, NodeFilter.SHOW_TEXT).nextNode();
            const r = document.createRange(); r.setStart(t, 2); r.collapse(true);
            const q = r.getBoundingClientRect();
            return { x: q.left + 1, y: q.top + q.height / 2 };
        });
        await page.mouse.click(betaPt2.x, betaPt2.y);
        await settled(page);
        await page.evaluate(() => handleCommand('clear_search'));
        await settled(page);
        await page.keyboard.type('Q');
        const typed2 = await page.evaluate(() => getMarkdownContent(false));
        assert(/^alpha one\nbeQta\nalpha two/.test(typed2),
            'status-bar Clear search keeps the caret where it was (' + JSON.stringify(typed2) + ')');
        sent = (await posts()).filter(m => m.startsWith('search_mode:'));
        n = await notice(page);
        assert(n.matches === 0 && sent[sent.length - 1] === 'search_mode:',
            'Clear search tells the status bar it is over (' + JSON.stringify(sent[sent.length - 1]) + ')');

        console.log('\n' + passed + ' passed, ' + failed + ' failed');
        if (failed) process.exitCode = 1;
    } finally {
        clearTimeout(deadline);
        await browser.close();
    }
}

main().catch(e => {
    console.error(e);
    process.exit(1);
});
