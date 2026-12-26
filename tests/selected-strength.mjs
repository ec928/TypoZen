/**
 * How strongly a selected control should be painted in a theme: DialogTheme.SelectedAlpha, worked
 * out here on its own so that a test can say what the app ought to have come to.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const cs = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'DialogTheme.cs'), 'utf8');
/** The app's own figure, read from its source. */
export const STRENGTH = Number((cs.match(/const double SelectedStrength = ([\d.]+);/) || [])[1]);

export const hex = (h) => [1, 3, 5].map(i => parseInt(String(h).slice(i, i + 2), 16));
export const over = (f, b, a) => f.map((v, i) => v * a + b[i] * (1 - a));
const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
const lum = (c) => { const [r, g, b] = c.map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** Contrast between two colours, 1 to 21. */
export const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const lab = (c) => {
    const [r, g, b] = c.map(lin);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
/** How far apart two colours look, times 100. */
export const apart = (a, b) => { const x = lab(a), y = lab(b); return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
/** What the toolbar and the sidebar are drawn on: a little off the page. */
export const groundOf = (bg) => {
    const c = hex(bg), dark = (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255 < 0.5;
    return over(dark ? [255, 255, 255] : [0, 0, 0], c, 0.05);
};
/** The part of it the sidebar's wide tabs and rows take, read from the page's stylesheet. */
export const WIDE = Number((fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'css', 'typozen.css'), 'utf8')
    .match(/--accent-bg-wide: [^;]*\* ([\d.]+)\)/) || [])[1]);
/** How much of the text's colour quiet text has, read from the app's source. */
export const QUIET = Number((fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'TypoZen_App.cs'), 'utf8')
    .match(/DialogTheme\.Quiet\(txBrush\.Color, bgBrush\.Color, ([\d.]+)\)/) || [])[1]);
/** The colour of quiet text on the page: DialogTheme.Quiet, worked out here on its own. */
export function quietText(theme) {
    const bg = hex(theme.Bg), tx = hex(theme.Tx), least = Math.min(4.5, 0.85 * ratio(tx, bg));
    const dark = (0.2126 * bg[0] + 0.7152 * bg[1] + 0.0722 * bg[2]) / 255 < 0.5;
    let c = over(tx, bg, QUIET).map(Math.round);
    for (let i = 0; i < 40 && ratio(c, bg) < least; i++) c = c.map(v => Math.round(dark ? v + (255 - v) * 0.04 : v * 0.96));
    return c;
}
/** The share of the accent, 0 to 0.5. */
export function selectedAlpha(theme) {
    const g = groundOf(theme.Bg), hi = hex(theme.Hi);
    let a = 0;
    while (a < 0.5 && apart(over(hi, g, a), g) < STRENGTH) a += 0.001;
    return a;
}
