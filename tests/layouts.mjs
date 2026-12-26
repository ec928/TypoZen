/**
 * The layouts, set the one way the app sets them: view_set:layout:, as the toolbar and View > Layout do.
 *
 *   scroll    one column, scrolling
 *   page      one page at a time
 *   pages     two pages side by side
 *   spreads   two pages side by side, scrolling: a PDF only
 *
 * Source only scrolls, and Reader and a book never do: there, scroll gives one page at a time.
 */
const NAMES = ['scroll', 'page', 'pages', 'spreads'];

/** The command, for a test that sends it from inside the page with others. */
export function layoutCmd(layout) {
    if (!NAMES.includes(layout)) throw new Error('no such layout: ' + layout);
    return 'view_set:layout:' + layout;
}

/** Set the layout of a puppeteer page, or of the app (launchApp). The caller waits for it to settle. */
export const setLayout = (target, layout) =>
    (target.eval || target.evaluate).call(target, (c) => handleCommand(c), layoutCmd(layout));

/** What an edit is tried in, by the name a test prints and the command: the hardest first. */
export const LAYOUTS = { 'two pages': layoutCmd('pages'), '1-column': layoutCmd('scroll') };
