/**
 * Every line of every file, saved and edited, stays the line.
 */
import fs from 'fs';
import path from 'path';
import { group, finish, here } from './page-suite.mjs';

// Every line of every Markdown and text file in the development folder, through the save logic.
// Not a user's own documents elsewhere on the machine: on 2026-12-08 those turned up two
// defects this had passed (no-break spaces, lines of asterisks); both lines are in HOSTILE now.
//
// Two checks on each line, with no exceptions for "harmless" differences:
//   1. render it and serialize it: the result is the line, byte for byte.
//   2. edit it (one character into its first and last text), save, take the character out:
//      the result is the line, byte for byte. An edit changes what was edited.
//
// This found, in two seconds, bugs that about a hundred suites had not: "0.48s" at the start
// of a line saved as "1. 48s", "\|" in a table became a new column, a titled image was lost on
// save. The suites check what someone thought of; this checks whatever people actually write.
//
// Files: everything in this repo, and the rest of the development folder when it is there, plus
// the list below, so the check means the same on any machine.
group('Every line of every file', { host: true }, async ({ page, ok }) => {
    const repo = path.join(here, '..');
    const started = Date.now();

    // What real files may not happen to contain today. One line each; tables and fences at the end.
    const HOSTILE = [
        'alpha **bold** omega', 'alpha __bold__ omega', 'alpha *ital* omega', 'alpha _ital_ omega', 'alpha ***both*** omega',
        'alpha ___both___ omega', 'alpha ~~gone~~ omega', 'alpha `code` omega', 'alpha `a  b` omega', 'alpha ``a`b`` omega', 'alpha ==mark== omega',
        'alpha [text](https://e.com/p) omega', 'alpha [text](https://e.com/p "Title") omega', "alpha [text](https://e.com/p 'Title') omega",
        'alpha [t](javascript:alert(1)) omega', 'alpha [t](<a b.md>) omega', 'alpha [ref][1] omega', '[1]: https://e.com "T"',
        'alpha <https://e.com> omega', 'alpha https://e.com/a_b_c omega', 'alpha ![pic](a.png) omega', 'alpha ![pic](a.png "T") omega',
        'alpha ![pic](a%20b.png) omega', 'alpha ![p](javascript:x) omega', '![only](a.png)', 'alpha <u>under</u> omega',
        'alpha <span style="color:red">red</span> omega', 'alpha <br> omega', 'alpha &amp; &lt; omega', 'alpha \\*not\\* omega',
        'alpha 2 * 3 * 4 omega', "' *****************", 'Signature: ____________', 'alpha ~~~~~~ omega', 'alpha snake_case_word omega', 'alpha [x] [ ] omega', 'alpha a|b omega', 'alpha [^1] omega',
        'alpha H~2~O x^2^ omega', 'alpha $x_1$ omega', 'alpha {{tag}} omega', 'alpha [narrator] omega', 'alpha  two   spaces omega',
        'alpha \ttab omega', 'alpha 日本語 emoji 😀 omega', 'alpha trailing  ', '  leading space', '    four spaces', '\ttab first',
        '- bullet', '* bullet', '+ bullet', '*   wide bullet', '   * three spaces', '     - five spaces', '- [ ] task', '- [x] done',
        '* [X] star task', '1. one', '1.nospace', '0. zero', '10.   wide', '   1. indented', '# h1', '###### h6', '## closed ##',
        '#  wide heading', '# C#', '> quote', '>no space', '>', '>   wide quote', '> > nested', '> [!NOTE]', '> [!note] Custom title',
        '> [!TIP]', '> [!UNKNOWN] x', '---', '-----', '- - -', '***', '___', '0.48s of spread', '3.14 is pi', '1.5 million', '2026.',
        '~~~', '\\# not heading', '1\\. not list', 'alpha # hash omega', '<div>html</div>', '<!-- comment -->', '|not a table',
        '| a | b |\n|---|---|\n| 1 | 2 |', '|a|b|\n|-|-|\n|1|2|', '| a | b |\n|:---|---:|\n| 1 | 2 |', '| a |\n|---|\n| x \\| y |',
        '  | a | b |\n  |---|---|\n  | 1 | 2 |', '| a | b |\n|---|---|\n| 1 |',
        '| a | b |\n|---|---|\n| x<br>y | `<br>` z<BR/>w |',
        '   |-- save\n   |   |-- Europe\n   |-- source', '| a | b |\n| c | d |\n| e | f |', '| x\n| a | b |\n|---|---|\n| 1 | 2 |', '```\ncode\n```', '```js\nlet a = 1;\n\n  b();\n```',
        '````c++\n```\ninner\n```\n````', '```\nunclosed', '```\n| a | b |\n|---|---|\n```',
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
            else if (/\.(md|markdown|txt)$/i.test(e.name)) { try { if (fs.statSync(p).size < 400000) files.push(p); } catch (x) {} }
        }
    })(fs.existsSync(path.join(repo, '..', 'MediaSuite.slnx')) ? path.join(repo, '..') : repo, 0);

    // Runs in the page: both checks on each block of a text.
    function checkText(text) {
        const bad = [];
        // The browser cannot hold these in a text node. Load keeps them in data-raw; check 2 covers it.
        const unholdable = /[\x00-\x08\x0b-\x1f]/;
        const MARK = '';
        const textNodes = (el) => {
            const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            const out = []; let t;
            while ((t = tw.nextNode())) { if (t.nodeValue.trim() && !t.parentElement.closest('.tz-tab')) out.push(t); }
            return out;
        };
        const raws = splitMarkdownToBlockRaws(text);
        const seen = window.__rtSeen || (window.__rtSeen = new Set());
        let lines = 0;
        for (const raw of raws) {
            if (!raw.trim()) continue;
            lines++;
            if (seen.has(raw)) continue;
            seen.add(raw);
            const fresh = createPreviewBlockEl(raw);
            const shown = blockDomToMarkdown(fresh);
            if (shown !== raw && !unholdable.test(raw)) bad.push({ check: 'roundtrip', raw, got: shown });
            // A callout with no title of its own shows the type's name, which is not in the line:
            // typing there gives it a title, correctly, and the title stays when the letter goes.
            const nodes = /^>\s*\[!\w+\]\s*$/.test(raw) ? 0 : textNodes(fresh).length;
            for (const where of nodes ? [0, nodes - 1] : []) {
                const el = createPreviewBlockEl(raw);
                const node = textNodes(el)[where];
                const at = where === 0 ? 0 : node.nodeValue.length;
                node.nodeValue = node.nodeValue.slice(0, at) + MARK + node.nodeValue.slice(at);
                let got = blockHtmlToMarkdown(el);
                if (got.indexOf(MARK) < 0) { bad.push({ check: 'edit vanished', raw, got }); continue; }
                got = got.replace(MARK, '');
                if (got !== raw) bad.push({ check: 'edit', raw, got });
            }
        }
        return { lines, bad };
    }

    let lines = 0;
    const failures = [];
    await page.evaluate(() => { window.__rtSeen = new Set(); localStorage.clear(); handleCommand('view_set:mode:preview'); setSourceDocExt('md'); });

    const hostileRes = await page.evaluate((list, fnSrc) => {
        const check = new Function('return (' + fnSrc + ')')();
        let total = 0;
        const bad = [], missing = [];
        for (const line of list) {
            const r = check(line);
            total += r.lines;
            for (const b of r.bad) bad.push(Object.assign({ file: '(hostile list)' }, b));
            if (!r.lines) missing.push(line);
        }
        return { lines: total, bad, missing };
    }, HOSTILE, checkText.toString());
    lines += hostileRes.lines;
    failures.push(...hostileRes.bad);
    for (const line of hostileRes.missing) failures.push({ file: '(hostile list)', check: 'no block', raw: line, got: '' });

    for (let start = 0; start < files.length; start += 20) {
        const batch = files.slice(start, start + 20).map(f => ({
            file: path.relative(repo, f),
            text: fs.readFileSync(f, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n')
        }));
        const res = await page.evaluate((items, fnSrc) => {
            const check = new Function('return (' + fnSrc + ')')();
            let total = 0;
            const bad = [];
            for (const it of items) {
                const r = check(it.text);
                total += r.lines;
                for (const b of r.bad) bad.push(Object.assign({ file: it.file }, b));
            }
            return { lines: total, bad };
        }, batch, checkText.toString());
        lines += res.lines;
        failures.push(...res.bad);
    }
    const show = (s) => JSON.stringify(String(s).length > 170 ? String(s).slice(0, 170) + '...' : s);
    const byCheck = {};
    failures.forEach(b => { byCheck[b.check] = (byCheck[b.check] || 0) + 1; });
    const seen = new Set();
    const unique = failures.filter(b => { const k = b.check + b.raw; if (seen.has(k)) return false; seen.add(k); return true; });
    unique.slice(0, Number(process.env.TZ_SHOW || 30)).forEach(b => ok(false, b.check + ' in ' + b.file + '\n         line  ' + show(b.raw) + '\n         saved ' + show(b.got)));
    ok(lines > 1000, 'there were lines to check (' + lines + ')');
    ok(!failures.length, 'every line is saved as it was, and an edit changes only what was edited');
    console.log(`files=${files.length} lines=${lines} failures=${failures.length} ${JSON.stringify(byCheck)} seconds=${Math.round((Date.now() - started) / 1000)}`);
});

await finish();
