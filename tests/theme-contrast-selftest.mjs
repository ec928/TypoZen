/**
 * Self-test: every theme's accent works, both as a colour and as a selection fill.
 *
 * Two separate properties, fixed in two different places, and this holds both.
 *
 * 1. The accent must contrast with the background as a COLOUR. It is used as one:
 *    links, the active tab underline, the outline bar, focus rings. Kindle Oat sat at
 *    1.85 against its background, Night Reading 1.92, Nocturnal Library 2.21 -- below
 *    the 3.0 usually taken as the floor for UI text. That is a palette defect and was
 *    fixed in TypoZen_Themes.json, not worked around in code.
 *
 * 2. A selected control is that accent laid over the surface, and must be seen as selected
 *    without shouting (Ed, 2026-12-26): equally strong in every theme, stronger than the mouse
 *    over a row, and its text readable. The app works out the opacity for each theme
 *    (DialogTheme.SelectedAlpha); selected-strength.mjs works it out again here, and
 *    status-theme-app checks that the app came to the same.
 *
 * node tests/theme-contrast-selftest.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { readEngineSource } from './engine-source.mjs';
import { STRENGTH, QUIET, hex, over, apart, ratio, groundOf, selectedAlpha, quietText } from './selected-strength.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.join(__dirname, '..');
const themes = JSON.parse(fs.readFileSync(path.join(appDir, 'TypoZen_Themes.json'), 'utf8'));

let passed = 0;
let failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log('  OK   ' + msg); }
    else { failed++; console.error('  FAIL ' + msg); }
}

// Floors. FG_MIN is the usual bar for UI text; FILL_MIN is what makes a tinted fill
// distinguishable from the surface behind it.
const FG_MIN = 3.0;
const FILL_MIN = 1.25;

const blend = (fg, bg, a) => over(fg, bg, a).map(Math.round);

console.log('--- 1. the accent works as a colour (links, tab underline, focus rings) ---');
{
    const bad = themes
        .map(t => ({ n: t.Name, r: ratio(hex(t.Hi), hex(t.Bg)) }))
        .filter(x => x.r < FG_MIN)
        .map(x => x.n + ' (' + x.r.toFixed(2) + ')');
    assert(bad.length === 0,
        'every theme accent clears ' + FG_MIN + ' against its background' +
        (bad.length ? ' -- short: ' + bad.join(', ') : ' (' + themes.length + ' themes)'));

    // The three that were fixed at source, named so a revert is caught here rather than
    // silently re-hidden by raising the opacity.
    // Skipped rather than failed when a theme has been removed from the palette file:
    // this guards against the source fix being reverted, and a theme that no longer
    // exists cannot regress. Failing here told the user their build was broken when all
    // they had done was edit their own themes.
    for (const n of ['Kindle Oat', 'Night Reading', 'Nocturnal Library']) {
        const t = themes.find(x => x.Name === n);
        if (!t) { console.log('  --   ' + n + ' is no longer in the palette, nothing to regress'); continue; }
        const r = ratio(hex(t.Hi), hex(t.Bg));
        assert(r >= FG_MIN, n + ' accent is still readable (' + r.toFixed(2) + ')');
    }
}

console.log('');
console.log('--- 2. what is selected is equally strong in every theme, and quiet ---');
{
    const css = fs.readFileSync(path.join(appDir, 'css', 'typozen.css'), 'utf8');
    assert(STRENGTH > 0, 'the app has one figure for it (' + STRENGTH + ')');
    const all = themes.map(t => {
        const g = groundOf(t.Bg), a = selectedAlpha(t), w = over(hex(t.Hi), g, a);
        return { n: t.Name, a, seen: apart(w, g), hover: apart(over(hex(t.Tx), g, 0.06), g), text: ratio(hex(t.Tx), w), was: ratio(hex(t.Tx), over(hex(t.Hi), g, 0.282)) };
    });
    const wrong = (test) => all.filter(test).map(x => x.n + ' (' + JSON.stringify(x) + ')').join(', ');
    let bad = wrong(x => Math.abs(x.seen - STRENGTH) > 0.2);
    assert(!bad, 'all ' + themes.length + ' themes reach it, with ' + Math.round(100 * Math.min(...all.map(x => x.a))) + '% to '
        + Math.round(100 * Math.max(...all.map(x => x.a))) + '% of the accent' + (bad ? ' -- not: ' + bad : ''));
    bad = wrong(x => x.seen < 1.5 * x.hover);
    assert(!bad, 'it is well above the mouse over a row' + (bad ? ' -- not: ' + bad : ''));
    bad = wrong(x => x.text < x.was);
    assert(!bad, 'and its text reads better than on the 28% it was' + (bad ? ' -- not: ' + bad : ''));
    assert(/--accent-bg: color-mix\(in srgb, var\(--accent, #3B82F6\) var\(--sel, 18%\), transparent\)/.test(css), 'the page paints what is selected with the share it is told');
    // The sidebar's tabs and rows, wide, take a part of it: quieter, but above the mouse over a row.
    const part = +(/--accent-bg-wide: color-mix\(in srgb, var\(--accent, #3B82F6\) calc\(var\(--sel, 18%\) \* ([\d.]+)\), transparent\)/.exec(css) || [])[1];
    bad = themes.map(t => { const g = groundOf(t.Bg); return { n: t.Name, r: apart(over(hex(t.Hi), g, selectedAlpha(t) * part), g) / apart(over(hex(t.Tx), g, 0.06), g) }; })
        .filter(x => !(x.r >= 1.2)).map(x => x.n + ' ' + x.r.toFixed(2)).join(', ');
    assert(part < 1 && !bad, 'the sidebar takes ' + part + ' of it, still above the mouse over a row' + (bad ? ' -- not: ' + bad : ''));
    // The sidebar's second colour: the theme's text at 80%. Solarized's own text is only 3.7.
    const quiet = themes.map(t => { const g = groundOf(t.Bg); return { n: t.Name, r: ratio(over(hex(t.Tx), hex(t.Bg), 0.8), g), of: ratio(hex(t.Tx), g) }; });
    bad = quiet.filter(x => x.r < 3 && x.r < 0.7 * x.of).map(x => x.n + ' ' + x.r.toFixed(2)).join(', ');
    assert(/--tx-muted: color-mix\(in srgb, var\(--tx, #F4F4F5\) 80%, var\(--bg, #18181B\)\)/.test(css) && !bad,
        'the quieter text in the sidebar can be read in every theme' + (bad ? ' -- not: ' + bad : ''));
    assert(/setProperty\('--sel', t\.Sel/.test(readEngineSource()), 'and takes that share with the theme');
}


console.log('');
console.log('--- 2b. quiet text (other tabs, the status bar, the theme name) can be read in every theme ---');
{
    // DialogTheme.Quiet, worked out again: status-theme-app checks the real bar's colours against it.
    const low = [], loud = [];
    for (const t of themes) {
        const own = ratio(hex(t.Tx), hex(t.Bg)), q = quietText(t), r = ratio(q, hex(t.Bg)), least = Math.min(4.5, 0.85 * own);
        if (r < least) low.push(t.Name + ' ' + r.toFixed(2));
        if (r > 0.9 * own) loud.push(t.Name + ' ' + r.toFixed(2) + ' of ' + own.toFixed(2));
    }
    assert(QUIET > 0 && !low.length, 'at least 4.5, or 85% of what the theme gives its own text' + (low.length ? ' -- not: ' + low.join(', ') : ''));
    assert(!loud.length, 'and it still steps back from the text' + (loud.length ? ' -- not: ' + loud.join(', ') : ''));
}

console.log('');
console.log('--- 3. search highlighting is theme-derived and visible in every theme ---');
{
    const css = fs.readFileSync(path.join(appDir, 'css', 'typozen.css'), 'utf8');
    const js = readEngineSource();

    // It was #f59e0b over rgba(255,180,0,.45): deliberate-looking on a warm light theme,
    // arbitrary on the other twenty-five. Same lesson as the accents themselves -- the
    // colour belongs to the palette, not to a literal in a stylesheet.
    // Since 2026-12-26 (Ed) a match keeps its own colour on a wash of the accent (--find-soft),
    // and the one you are on is solid: --accent under --accent-tx.
    const findRule = (css.match(/::highlight\(typozen-find\)\s*\{([^}]*)\}/) || [])[1] || '';
    const curRule = (css.match(/::highlight\(typozen-find-current\)\s*\{([^}]*)\}/) || [])[1] || '';
    assert(/background-color:\s*var\(--find-soft\)/.test(findRule) && !/(^|[^-])color:/.test(findRule),
        'every match keeps its own colour on the --find-soft wash');
    const srcHit = (css.match(/#source-cm \.tz-src-hit\s*\{([^}]*)\}/) || [])[1] || '';
    assert(/background-color:\s*var\(--find-soft\)/.test(srcHit), 'Source hits get the same wash');
    assert(/background-color:\s*var\(--accent[,)]/.test(curRule) && /(^|[^-])color:\s*var\(--accent-tx[,)]/.test(curRule),
        'the current match is solid accent');
    const WASH = Number((css.match(/--find-soft: color-mix\(in srgb, var\(--accent, #3B82F6\) (\d+)%, transparent\)/) || [])[1]) / 100;
    assert(WASH > 0, 'the wash is a share of the accent (' + WASH + ')');

    // An accent word must read against the page. Section 1 holds the accent to FG_MIN as a
    // colour; checked here too, for the job it now does.
    const accentLow = themes.map(t => ({ n: t.Name, r: ratio(hex(t.Hi), hex(t.Bg)) }))
        .filter(x => x.r < FG_MIN).map(x => x.n + ' (' + x.r.toFixed(2) + ')');
    assert(accentLow.length === 0, 'a match in the accent clears ' + FG_MIN + ' against the page' +
        (accentLow.length ? ' -- short: ' + accentLow.join(', ') : ''));

    // The page's words on the wash, the wash against the page, and the current match against
    // the others: told apart at a glance is the point of it.
    const seen = themes.map(t => {
        const w = blend(hex(t.Hi), hex(t.Bg), WASH);
        return { n: t.Name, words: ratio(hex(t.Tx), w), wash: ratio(w, hex(t.Bg)), current: ratio(hex(t.Hi), w) };
    });
    for (const [what, least, name] of [['words', 3.1, 'the words of a match read on its wash'],   // Solarized's own text is only 4.1 on its page
        ['wash', 1.1, 'the wash shows on the page'], ['current', 1.6, 'the current match stands out from the others']]) {
        const low = seen.filter(x => x[what] < least).map(x => x.n + ' (' + x[what].toFixed(2) + ')');
        assert(low.length === 0, name + ' (' + least + ', lowest ' + Math.min(...seen.map(x => x[what])).toFixed(2) + ')' +
            (low.length ? ' -- short: ' + low.join(', ') : ''));
    }

    // The highlighter (Hi2) is a colour of its own because it must not read as the
    // accent: on Gruvbox and Ayu, whose accents are orange, a fixed amber made selection,
    // search and highlights one colour. Its wash (26% in typozen.css) must also show.
    const hueOf = (c) => {
        const [r, g, b] = c.map(v => v / 255);
        const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
        if (d === 0) return null;
        const h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
        return h * 60;
    };
    const hi2Bad = themes.map(t => {
        if (!/^#[0-9a-f]{6}$/i.test(t.Hi2 || '')) return t.Name + ' (no Hi2)';
        const h1 = hueOf(hex(t.Hi)), h2 = hueOf(hex(t.Hi2));
        const apart = (h1 === null || h2 === null) ? 180 : Math.min(Math.abs(h1 - h2), 360 - Math.abs(h1 - h2));
        if (apart < 40) return t.Name + ' (Hi2 only ' + apart.toFixed(0) + ' deg from Hi)';
        const r = ratio(blend(hex(t.Hi2), hex(t.Bg), 0.26), hex(t.Bg));
        if (r < 1.12) return t.Name + ' (Hi2 wash ' + r.toFixed(3) + ')';
        return null;
    }).filter(Boolean);
    assert(hi2Bad.length === 0,
        'every theme has a highlighter apart from its accent and visible as a wash' +
        (hi2Bad.length ? ' -- ' + hi2Bad.join(', ') : ''));
}

console.log('');
console.log('passed=' + passed + ' failed=' + failed);
if (failed) {
    console.error('');
    console.error('THEME CONTRAST SELFTEST FAILED');
    process.exit(1);
}
console.log('');
console.log('THEME CONTRAST SELFTEST PASSED');
process.exit(0);
