/**
 * Books: their styles, opening, covers, sentences and hyphens.
 */
import fs from 'fs';
import path from 'path';
import { group, finish, appDir, here } from './page-suite.mjs';
import { JSDOM } from 'jsdom';
import { readSpine, bookBlocks, readToc } from './epub-zip.mjs';
import os from 'os';
import { settled } from './settle.mjs';
import { setLayout } from './layouts.mjs';

// A book's CSS goes through an allowlist (06-render-epub.js applyBookStyles), headless.
//
// The page must be the reader's whatever a publisher writes. Found on 2026-09-26: Zones of
// Thought's `body { margin: 0 1.5em 0 1em }` landed on #editor -- the element that is the
// page -- and pushed the right column of every spread off the window. It had been possible
// since the book stylesheet was first scoped, and was found only because that book was
// opened. This test is the hostile stylesheet no book has shipped yet: every way a rule
// could move, resize or escape the page, plus the things that must still get through.
group('A book\'s own styles', { height: 800 }, async ({ page, ok: assert }) => {
    const HOSTILE = `
    @import url(elsewhere.css);
    @page { margin: 1in }
    html { width: 3000px; overflow: scroll }
    body { margin: 0 1.5em 0 1em; padding: 2em; width: 500px; position: absolute; left: 40px;
           column-count: 3; background-color: #fff; color: #000; font-family: Georgia, serif;
           line-height: 2; text-align: justify; hyphens: auto; transform: rotate(3deg) }
    body p { text-indent: 1.5em }
    body > p.kid { font-style: italic }
    div { margin: 0 20%; padding: 0 }
    p.wide { width: 1200px; min-width: 900px; position: fixed; top: 0; left: -500px;
             white-space: nowrap; margin-left: -3em; z-index: 99 }
    p.keep { color: rgb(200, 0, 0); margin: 1em 0 0 2em; border-left: 2px solid rgb(0, 0, 200);
             font-size: 0.88em; letter-spacing: 0.05em }
    h2.part { page-break-before: always; break-after: page }
    p.rem { margin-top: 2rem }
    @media screen { body { margin-left: 3em } #chrome-probe, p.media { color: rgb(0, 150, 0) } }
    ::selection { background: red }
    body ::selection { background: red }
    @font-face { font-family: BookFace; src: url(fonts/face.ttf) }
    p.s1 + p.s2 { letter-spacing: 3px }
    h2.part + p { word-spacing: 7px }
    p:first-child { font-variant-caps: small-caps }
    div.pc > :first-child { font-weight: 700 }
    .pc p + p { text-decoration-line: underline }
    table.wide { width: 2400px; max-width: none }
    table.wide td { overflow-wrap: normal; white-space: normal }
    `;
    await page.waitForFunction(() => typeof handleCommand === 'function' && typeof applyBookStyles === 'function', { timeout: 15000 });

    const r = await page.evaluate((css) => {
        const ed = document.getElementById('editor');
        // Book-shaped content: the app's .block wrappers holding the publisher's elements.
        ed.innerHTML =
            '<div class="block"><p class="kid">kid</p></div>' +
            '<div class="block"><div class="pubdiv">publisher div</div></div>' +
            '<div class="block"><p class="wide">wide wide wide wide wide wide wide wide wide wide wide wide</p></div>' +
            '<div class="block"><p class="keep">keep</p></div>' +
            '<div class="block"><h2 class="part">Part</h2></div>' +
            '<div class="block"><p class="media">media</p></div>' +
            // Neighbours at the top level of a chapter sit in neighbouring blocks.
            '<div class="block"><p class="s1">one</p></div>' +
            '<div class="block"><p class="s2">two</p></div>' +
            '<div class="block"><h2 class="part">Heading</h2></div>' +
            '<div class="block"><p class="afterh">after heading</p></div>' +
            '<div class="block" data-chapter-start="1"><p class="chfirst">chapter opens</p></div>' +
            '<div class="block"><p class="plain">ordinary paragraph</p></div>' +
            // A container the book kept: positions and siblings inside it are real.
            '<div class="block"><div class="pc"><p class="n1">x</p><p class="n2">y</p></div></div>' +
            // A table wider than any column, by declaration and by an unbreakable word.
            '<div class="block"><table class="wide"><tr><td>' + 'Supercalifragilistic'.repeat(12) +
            '</td><td>b</td></tr></table></div>';
        const probe = document.createElement('div');
        probe.id = 'chrome-probe'; probe.textContent = 'app chrome';
        document.body.appendChild(probe);
        const blockBefore = getComputedStyle(ed.querySelector('.block')).paddingLeft;
        // The control: the same page and content with no book stylesheet, so the only
        // difference measured afterwards is what the stylesheet did.
        const before = getComputedStyle(ed);
        const was = { ml: before.marginLeft, mr: before.marginRight, pos: before.position,
                      lh: before.lineHeight, cols: before.columnCount, w: ed.getBoundingClientRect().width };

        applyBookStyles([css], 'book/', 0.88);
        const sheet = document.getElementById('book-styles').textContent;

        const cs = getComputedStyle(ed), er = ed.getBoundingClientRect();
        const q = (s) => ed.querySelector(s);
        const wide = q('p.wide'), wideCs = getComputedStyle(wide), wr = wide.getBoundingClientRect();
        const keep = getComputedStyle(q('p.keep'));
        const inline = sanitizeBookHtml('<p style="position:fixed;top:0;margin-left:-5em;color:rgb(200,0,0);font-style:italic;width:3000px">x</p>');
        // An inline url() is relative to its chapter (Text/), like an img src, not to the
        // package folder: ../Images/ from Text/ is OEBPS/Images/.
        const savedBase = _bookAssetsBase, savedDirs = _bookBlockDirs;
        _bookAssetsBase = 'https://localbooks/k/OEBPS/';
        _bookBlockDirs = ['Text/'];
        const ib = document.createElement('div');
        ib.className = 'block'; ib.setAttribute('data-model-index', '0');
        ib.innerHTML = sanitizeBookHtml('<div style="background-image: url(../Images/plate.png)">p</div>');
        rewriteBookUrls(ib);
        const inlineUrl = ib.firstElementChild.getAttribute('style');
        // srcset, like src: on a scaled display the 2x candidate is the one loaded.
        const sb = document.createElement('div');
        sb.className = 'block'; sb.setAttribute('data-model-index', '0');
        sb.innerHTML = sanitizeBookHtml('<img src="../Images/t.png" srcset="../Images/t-2x.png 2x, ../Images/t.png 1x" alt="">');
        rewriteBookUrls(sb);
        const srcsetOut = (sb.querySelector('img') || { getAttribute: () => '' }).getAttribute('srcset');
        _bookAssetsBase = savedBase; _bookBlockDirs = savedDirs;
        return {
            sheet, was, blockBefore,
            ed: { ml: cs.marginLeft, mr: cs.marginRight, pl: cs.paddingLeft, pos: cs.position,
                  cols: cs.columnCount, lh: cs.lineHeight, font: cs.fontFamily, tf: cs.transform,
                  bg: cs.backgroundColor, w: er.width, left: er.left },
            blockPad: getComputedStyle(ed.querySelector('.block')).paddingLeft,
            blockMargin: getComputedStyle(ed.querySelector('.block')).marginLeft,
            pubdivMargin: getComputedStyle(q('.pubdiv')).marginLeft,
            kidItalic: getComputedStyle(q('p.kid')).fontStyle,
            kidIndent: getComputedStyle(q('p.kid')).textIndent,
            wide: { pos: wideCs.position, ws: wideCs.whiteSpace, ml: wideCs.marginLeft, minW: wideCs.minWidth,
                    maxW: wideCs.maxWidth, z: wideCs.zIndex, left: wr.left, right: wr.right },
            edRight: er.right, edLeft: er.left,
            keep: { color: keep.color, mt: keep.marginTop, ml: keep.marginLeft, border: keep.borderLeftColor, ls: keep.letterSpacing },
            part: { bb: getComputedStyle(q('h2.part')).breakBefore, ba: getComputedStyle(q('h2.part')).breakAfter },
            media: getComputedStyle(q('p.media')).color,
            chrome: getComputedStyle(probe).color,
            inline, inlineUrl, srcsetOut,
            sib: {
                s2: getComputedStyle(q('p.s2')).letterSpacing,
                s1: getComputedStyle(q('p.s1')).letterSpacing,
                afterh: getComputedStyle(q('p.afterh')).wordSpacing,
                chfirst: getComputedStyle(q('p.chfirst')).fontVariantCaps,
                plain: getComputedStyle(q('p.plain')).fontVariantCaps,
                n1: getComputedStyle(q('p.n1')).fontWeight,
                n2w: getComputedStyle(q('p.n2')).fontWeight,
                n2u: getComputedStyle(q('p.n2')).textDecorationLine,
                n1u: getComputedStyle(q('p.n1')).textDecorationLine
            },
            table: { w: q('table.wide').getBoundingClientRect().width, sw: q('table.wide').scrollWidth, edW: er.width }
        };
    }, HOSTILE);

    // The page itself: nothing the publisher wrote may size, place or scroll it.
    assert(r.ed.ml === r.was.ml && r.ed.mr === r.was.mr, 'body margins do not reach the page (' + r.ed.ml + ' / ' + r.ed.mr + ')');
    assert(r.ed.pl === '0px', 'body padding does not reach the page (' + r.ed.pl + ')');
    assert(r.ed.pos === r.was.pos && r.ed.tf === 'none', 'body position and transform do not reach the page');
    assert(r.ed.cols === r.was.cols, 'body column-count does not reach the page');
    assert(Math.abs(r.ed.w - r.was.w) < 0.5, 'body/html width does not resize the page (' + r.ed.w + ' vs ' + r.was.w + ')');
    assert(r.ed.lh === r.was.lh, 'the reader\'s leading, not the book\'s');
    assert(!/background/.test((r.sheet.match(/#editor \{[^}]*\}/g) || []).join(' ')), 'the theme\'s paper, not the book\'s');
    assert(/Georgia/.test(r.ed.font), 'but the book\'s typeface on body still applies');
    assert(!/@media[^{]*\{[^}]*#editor \{[^}]*margin/.test(r.sheet), 'including body rules inside @media');

    // The app's own blocks keep their box; the publisher's elements inside them are styled.
    assert(r.blockPad === r.blockBefore && r.blockMargin === '0px', 'a publisher div rule does not restyle the app\'s .block (' + r.blockPad + ')');
    assert(r.pubdivMargin !== '0px', 'while the publisher\'s own div still gets it (' + r.pubdivMargin + ')');
    assert(r.kidItalic === 'italic', '`body > p` still reaches a paragraph inside a block');
    assert(r.kidIndent !== '0px', '`body p` styles paragraphs, not the page (' + r.kidIndent + ')');

    // An element inside the book cannot leave its column.
    assert(r.wide.pos === 'static' && r.wide.z === 'auto', 'position:fixed and z-index are dropped');
    assert(r.wide.ml === '0px' || !/^-/.test(r.wide.ml), 'a negative margin is dropped (' + r.wide.ml + ')');
    assert(r.wide.minW === '0px' || r.wide.minW === 'auto', 'an absolute min-width is dropped (' + r.wide.minW + ')');
    assert(r.wide.maxW === '100%', 'a fixed width is capped at the column (' + r.wide.maxW + ')');
    assert(!/nowrap/.test(r.wide.ws), 'white-space: nowrap is dropped');
    assert(r.wide.left >= r.edLeft - 0.5 && r.wide.right <= r.edRight + 0.5,
        'the hostile paragraph stays inside the page (' + r.wide.left + '..' + r.wide.right + ' within ' + r.edLeft + '..' + r.edRight + ')');

    // What a book legitimately uses still gets through.
    assert(r.keep.color === 'rgb(200, 0, 0)', 'a chosen (non-neutral) colour is kept');
    assert(r.keep.ml !== '0px' && r.keep.mt !== '0px', 'indents and paragraph spacing are kept');
    assert(r.keep.border === 'rgb(0, 0, 200)', 'borders are kept');
    assert(r.keep.ls !== 'normal', 'letter-spacing is kept');
    assert(/font-size: 1em/.test(r.sheet), 'relative sizes are divided through by the reader\'s size (0.88em / 0.88)');
    assert(r.part.bb === 'column' && r.part.ba === 'auto', 'a page break before becomes a column break; after is neutralised');
    assert(!/\drem\b/.test(r.sheet), 'rem becomes em');
    assert(/url\("book\/fonts\/face\.ttf"\)/.test(r.sheet), 'an embedded font is kept, its url rebased on the book');

    // Nothing reaches outside the book.
    assert(r.media === 'rgb(0, 150, 0)', 'a rule inside @media applies to the book');
    assert(r.chrome !== 'rgb(0, 150, 0)', 'and does not reach the application\'s own elements');
    assert(!/selection/.test(r.sheet), '::selection rules are dropped (the theme owns selection)');
    assert(!/@import|@page/.test(r.sheet), '@import and @page are dropped');

    // What the book said about neighbours still holds, though each top-level element is
    // alone in its own .block (Blindsight's p + p, The Churn's h2 + p).
    assert(r.sib.s2 === '3px' && r.sib.s1 !== '3px', '`p + p` reaches the second of two top-level paragraphs, not the first');
    assert(r.sib.afterh === '7px', '`h2 + p` reaches the paragraph after a top-level heading');
    assert(r.sib.chfirst === 'small-caps', 'a leading :first-child is the first element of a chapter');
    assert(r.sib.plain !== 'small-caps', 'and not every paragraph, though each is alone in its block');
    assert(r.sib.n1 === '700' && r.sib.n2w !== '700', 'positions inside a container the book kept are its own');
    assert(r.sib.n2u === 'underline' && r.sib.n1u !== 'underline', 'and so are siblings inside it');

    assert(r.table.w <= r.table.edW + 0.5 && r.table.sw <= r.table.edW + 0.5,
        'a table fits the page, whatever width the book declares or its longest word needs (' +
        Math.round(r.table.w) + 'px in ' + Math.round(r.table.edW) + 'px)');

    // Inline style="" is the second way in, through the same allowlist.
    assert(!/position|top|margin-left/.test(r.inline), 'inline position, offsets and negative margins are dropped (' + r.inline + ')');
    assert(/max-width: 100%/.test(r.inline), 'an inline fixed width is capped at the column');
    assert(/color/.test(r.inline) && /italic/.test(r.inline), 'inline colour and italic are kept');
    assert(/url\("https:\/\/localbooks\/k\/OEBPS\/Images\/plate\.png"\)/.test(r.inlineUrl || ''),
        'an inline url() resolves against its chapter\'s folder (' + r.inlineUrl + ')');
    assert(r.srcsetOut === 'https://localbooks/k/OEBPS/Images/t-2x.png 2x, https://localbooks/k/OEBPS/Images/t.png 1x',
        'srcset resolves like src -- the 2x picture a scaled display loads (' + r.srcsetOut + ')');
});

// Two non-breaking spaces after every sentence do not glue a passage into one word (2026-12-24).
//
// Feersum Endjinn has 3,800 pairs. A line cannot break at one, so "Path.  Other path." was cut
// inside "Other" wherever the line ended. Judged by what was drawn: no word may sit on two lines.
// What the publisher placed with the same character -- ornaments, "Mr. Darcy", chapter numbers,
// long runs, <pre>, a Word document -- must be left alone.
group('Spaces between sentences', { width: 1000, height: 700 }, async ({ page, same }) => {
    const N = '\u00a0';
    const words = 'Sky. Blue. Clouds. Walk. Path. Trees. Bush. Path. Other path. Sky again. Hills. Oh! Oh; shadow. Fright. Laugh! Bigger bush. Flat grass.';
    const glued = words.replace(/([.!]) /g, '$1' + N + N);
    const body = [
        '<p id="raw">' + glued + '</p>',
        '<p id="ent">' + glued.replace(/\u00a0/g, '&nbsp;') + '</p>',
        '<p id="tag">He <i>ran.</i>' + N + N + '<b>She</b> &#8220;stayed.&#8221;' + N + N + '&#8220;Why?&#8221;</p>',
        '<p id="word">I turned a page.<span>&nbsp;\n</span>The next <i>was</i> torn.<span>&nbsp; </span><i>Odd.</i></p>',
        '<p id="end">The end.</p><p id="gap"><span>&nbsp;&nbsp;</span></p><p>After the gap.</p>',
        '<p id="orn">*' + N + N + N + '*' + N + N + N + '*</p>',
        '<p id="orn2">+&nbsp;&nbsp;&nbsp;+&#160;&#160;&#160;+</p>',
        '<p id="num">2' + N + N + 'DANEEL</p>',
        '<p id="one">Mr.' + N + 'Darcy</p>',
        '<p id="far">Fiction.' + N.repeat(9) + '2.' + N.repeat(9) + 'Life</p>'
    ];
    const doc = (html) => '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>T</title></head><body>' + html + '</body></html>';
    const book = (source, docs) => JSON.stringify({
        fmt: 2, title: 'Spaces', author: 'Test', source, assetsBase: 'https://localbooks/spaces/',
        css: [], cssDirs: [], toc: [], landmarks: [], docs: docs.map((h, i) => ({ href: 'c' + i + '.xhtml', html: doc(h) }))
    });
    await page.waitForFunction(() => typeof loadBookPayload === 'function', { timeout: 15000 });

    const open = async (source, docs) => {
        await page.evaluate(j => loadBookPayload(j, -1), book(source, docs));
        await settled(page);
    };
    const text = (re) => page.evaluate((s) => {
        const b = [...document.querySelectorAll('#editor .block')].find(e => new RegExp(s).test(e.textContent));
        return b ? b.textContent.trim() : null;
    }, re);
    // Words with letters on more than one line, in every paragraph on the page.
    const cutWords = () => page.evaluate(() => {
        const cut = [];
        for (const b of document.querySelectorAll('#editor .block')) {
            const walk = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
            let n;
            while ((n = walk.nextNode())) {
                for (const m of n.nodeValue.matchAll(/[A-Za-z]{2,}/g)) {
                    const r = document.createRange();
                    r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
                    if (new Set([...r.getClientRects()].map(q => Math.round(q.top))).size > 1) cut.push(m[0]);
                }
            }
        }
        return cut.join(' ');
    });

    await open('epub', [body.join('')]);
    for (const cols of [2, 1]) {
        await setLayout(page, cols === 2 ? 'pages' : 'page');
        await settled(page);
        // Several widths: where the line happens to end decides whether a word is cut.
        for (const w of [1000, 940, 880, 1100]) {
            await page.setViewport({ width: w, height: 700 });
            await settled(page);
            same(cols + ' column(s), ' + w + ' px wide: no word is cut', await cutWords(), '');
        }
    }
    same('typed as characters: one ordinary space', await text('^Sky'), words);
    same('across tags and quotes too', await text('^He ran'), 'He ran. She \u201cstayed.\u201d \u201cWhy?\u201d');
    same('and as Word writes it, inside a span', await text('^I turned'), 'I turned a page. The next was torn. Odd.');
    same('an empty paragraph after a sentence keeps its spaces', await page.evaluate(() => /The end[\s\S]*?(?:&nbsp;|\u00a0){2}[\s\S]*After the gap/.test(DocumentModel.blocks.map(b => b.raw).join(''))), true);
    same('an ornament keeps its spacing', await text('^\\*'), ['*', '*', '*'].join(N + N + N));
    same('and so does one spelled out as &nbsp;', await text('^\\+'), ['+', '+', '+'].join(N + N + N));
    same('a chapter number keeps its spacing', await text('DANEEL'), '2' + N + N + 'DANEEL');
    same('a single one still holds its words together', await text('Darcy'), 'Mr.' + N + 'Darcy');
    same('a long run still places its text', await text('Fiction'), 'Fiction.' + N.repeat(9) + '2.' + N.repeat(9) + 'Life');

    await open('epub', ['<pre>One.' + N + N + 'Two.</pre>']);
    same('preformatted text is left as it is', await text('^One'), 'One.' + N + N + 'Two.');
    await open('docx', ['<p>One.' + N + N + 'Two.</p>']);
    same('a Word document is left as it is', await text('^One'), 'One.' + N + N + 'Two.');
});

// A real book, loaded as blocks of its own HTML, behaves like a document.
//
// The claim behind the whole design is that only three things need to know a document is a
// book -- how a block renders, what its text is, and which Markdown assumptions to stop
// making -- and that everything else keeps working unchanged. This checks both halves of
// that against an actual novel: the fidelity that conversion was losing, and the features
// that are supposed to carry on regardless.
//
// Uses the books in tests/. A converter looks perfectly reasonable against a hand-written
// fixture; it was counting images and headings in a real one that showed the old path
// dropping every image, every link and 16 of 17 headings.
group('Opening and reading', { width: 1280 }, async ({ page, info, ok: assert }) => {
    const books = fs.readdirSync(here)
        .filter(f => f.toLowerCase().endsWith('.epub'))
        .sort();

    if (!books.length) {
        console.log('  --   no .epub in tests/, nothing to verify.');
        return;
    }
    const dom = new JSDOM('');
    // One book in depth, then every other book shallowly: the deep checks need a known
    // shape, the shallow ones catch a book whose markup breaks an assumption.
    const primary = books.find(b => /matter/i.test(b)) || books[0];

    console.log('=== ' + primary + ' ===');
    const spine = readSpine(path.join(here, primary));
    const { blocks, docStart } = bookBlocks(spine, dom);
    const toc = readToc(spine, docStart, dom);
    info(spine.title + ' / ' + spine.author + ' — ' + spine.docs.length +
        ' documents, ' + blocks.length + ' blocks, ' + toc.length + ' TOC entries');

    const loaded = await page.evaluate((bs, tc) => {
        const n = DocumentModel.fromBookBlocks(bs, tc);
        return { n: n, kind: DocumentModel.kind };
    }, blocks, toc);
    assert(loaded.kind === 'epub', 'the model knows it is holding a book');
    assert(loaded.n === blocks.length,
        'every block of the book is in the model (' + loaded.n + ')');

    console.log('\n--- the fidelity conversion was losing ---');
    const fid = await page.evaluate(() => {
        const raws = DocumentModel.blocks.map(b => b.raw);
        const all = raws.join('');
        const count = (re) => (all.match(re) || []).length;
        // Render a sample through the real block renderer, not by inspecting strings.
        const host = document.createElement('div');
        document.body.appendChild(host);
        let renderedImgs = 0, renderedTags = 0;
        const withImg = raws.filter(r => /<img/i.test(r)).slice(0, 5);
        const withEm = raws.filter(r => /<(i|em)\b/i.test(r)).slice(0, 5);
        for (const r of withImg.concat(withEm)) {
            const el = document.createElement('div');
            el.className = 'block';
            host.appendChild(el);
            renderBlockPreview(el, r);
            renderedImgs += el.querySelectorAll('img').length;
            renderedTags += el.querySelectorAll('i, em, b, strong, span').length;
        }
        host.remove();
        return {
            images: count(/<img/gi), links: count(/<a\b/gi),
            listItems: count(/<li\b/gi), headings: count(/<h[1-6]\b/gi),
            emphasis: count(/<(i|em)\b/gi),
            renderedImgs, renderedTags,
            sampleImgBlocks: withImg.length, sampleEmBlocks: withEm.length
        };
    });
    info('in the book: ' + fid.images + ' images, ' + fid.links + ' links, ' +
        fid.listItems + ' list items, ' + fid.headings + ' headings, ' +
        fid.emphasis + ' emphasis');
    assert(fid.headings > 0, 'the book has headings, so the outline has something to show');
    assert(fid.emphasis > 0, 'the book has italics — novels are full of them');
    assert(fid.renderedTags > 0,
        'inline markup survives rendering (' + fid.renderedTags + ' elements)');
    if (fid.sampleImgBlocks > 0) {
        assert(fid.renderedImgs === fid.sampleImgBlocks,
            'every sampled image block renders an <img> (' + fid.renderedImgs +
            '/' + fid.sampleImgBlocks + ')');
    } else {
        info('this book has no images in its text blocks; skipping the image check');
    }

    console.log('\n--- search reads the book, not its markup ---');
    const hay = await page.evaluate(() => {
        const h = getFindHaystack();
        return {
            kind: h.kind, len: h.haystack.length,
            hasTags: /<\/?(p|div|span|i|em|h[1-6])\b/i.test(h.haystack),
            hasClass: /class\s*=/.test(h.haystack),
            hasHref: /href\s*=/.test(h.haystack),
            sample: h.haystack.slice(2000, 2200)
        };
    });
    info('haystack: ' + hay.len + ' chars, kind ' + hay.kind);
    assert(!hay.hasTags, 'no tags in the search surface');
    assert(!hay.hasClass, 'no class attributes — searching a book must not match styling');
    assert(!hay.hasHref, 'no hrefs either');
    assert(hay.len > 100000, 'and it is the whole book, not one chapter (' + hay.len + ')');

    console.log('\n--- the outline comes from the book’s own headings ---');
    const outline = await page.evaluate(() => {
        updateOutline();
        const items = document.querySelectorAll('#outline-list .outline-item');
        return {
            count: items.length,
            first: Array.prototype.slice.call(items, 0, 5).map(x => x.innerText),
            anyHash: Array.prototype.some.call(items, x => /^#/.test(x.innerText)),
            anyTag: Array.prototype.some.call(items, x => /[<>]/.test(x.innerText))
        };
    });
    info('outline: ' + outline.count + ' entries — ' + JSON.stringify(outline.first));
    assert(outline.count === toc.length,
        'the outline is exactly the book’s TOC (' + outline.count + ' vs ' +
        toc.length + ')');
    assert(!outline.anyHash, 'no stray hashes — these are <h1>..<h6>, not Markdown');
    assert(!outline.anyTag, 'and no markup leaked into the titles');

    console.log('\n--- a book is read-only ---');
    const ro = await page.evaluate(() => {
        setEditorEditable(true);              // the strongest thing a caller can ask for
        const after = editor.getAttribute('contenteditable');
        return { editable: after, readerClass: editor.classList.contains('reader-mode') };
    });
    assert(ro.editable === 'false',
        'asking to make the editor editable is refused for a book (' + ro.editable + ')');
    assert(ro.readerClass, 'and it is left in reader mode');

    const serial = await page.evaluate(() => {
        const t = getMarkdownContent(false);
        return { len: t.length, hasTags: /<\/?(p|div|span)\b/i.test(t) };
    });
    assert(serial.len > 100000 && !serial.hasTags,
        'serialising a book gives its text, never its markup (' + serial.len + ' chars)');

    console.log('\n--- every other book loads without throwing ---');
    for (const b of books.filter(x => x !== primary)) {
        let bs = [], tc = [];
        try {
            const sp = readSpine(path.join(here, b));
            const bb = bookBlocks(sp, dom);
            bs = bb.blocks;
            tc = readToc(sp, bb.docStart, dom);
        } catch (e) {
            assert(false, b + ': could not be read — ' + e.message);
            continue;
        }
        const r = await page.evaluate((arr, t) => {
            DocumentModel.fromBookBlocks(arr, t);
            updateOutline();
            const h = getFindHaystack();
            return {
                blocks: DocumentModel.blocks.length,
                outline: document.querySelectorAll('#outline-list .outline-item').length,
                hayLen: h.haystack.length,
                hayTags: /<\/?(p|div|span)\b/i.test(h.haystack)
            };
        }, bs, tc);
        info(b.slice(0, 40) + ' — ' + r.blocks + ' blocks, ' + r.outline +
            ' outline entries, ' + r.hayLen + ' chars of text');
        assert(r.blocks > 100 && r.hayLen > 10000 && !r.hayTags,
            b.slice(0, 40) + ': loads, is searchable as text, and keeps its structure');
        // Dune is the reason this is asserted for every book: it contains no
        // <h1>..<h6> whatsoever, so any outline built by inference is empty.
        assert(r.outline > 1 && r.outline === tc.length,
            b.slice(0, 40) + ': its outline is its own TOC (' + r.outline +
            ' of ' + tc.length + ')');
    }
});

// A book's SVG written with a namespace prefix is drawn as SVG (2026-12-08).
//
// <svg:svg><svg:image xlink:href="cover.jpg"/></svg:svg> is valid XHTML, and some publishers
// draw the cover that way. The page parses chapters as HTML, which has no prefixes, so the
// cover became an unknown element: never requested, a 26 px empty line, and the book opened
// on an empty page. 2 of the 148 books in a real library did this. A prefix other than "svg:"
// bound to the SVG namespace counts too.
group('A drawn cover', { height: 800 }, async ({ page, same }) => {
    const SVG = 'http://www.w3.org/2000/svg';
    const head = '<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"';
    const payload = JSON.stringify({
        fmt: 2, title: 'Covers', author: 'Test', assetsBase: 'https://localbooks/covers_test/OEBPS/',
        css: [], cssDirs: [], toc: [], landmarks: [],
        docs: [
            { href: 'cover.xhtml', html: head + ' xmlns:svg="' + SVG + '" xmlns:xlink="http://www.w3.org/1999/xlink"><head><title>Cover</title></head><body>'
                + '<div id="cov"><svg:svg viewBox="0 0 1200 1600" width="100%" height="100%"><svg:image width="1200" height="1600" xlink:href="Images/cover.jpg"/></svg:svg></div></body></html>' },
            { href: 'ch1.xhtml', html: head + '><head><title>One</title></head><body><h1>Chapter One</h1><p>It began with svg:svg in the text, which stays text.</p></body></html>' },
            { href: 'map.xhtml', html: head + ' xmlns:s="' + SVG + '"><head><title>Map</title></head><body><p>The map:</p>'
                + '<div><s:svg viewBox="0 0 10 10" width="200" height="200"><s:rect width="10" height="10" fill="red"/></s:svg></div></body></html>' }
        ]
    });
    await page.setRequestInterception(true);
    page.on('request', r => (r.url().startsWith('file:') || r.url().startsWith('data:')) ? r.continue() : r.respond({ status: 404, body: '' }));
    await page.waitForFunction(() => typeof loadBookPayload === 'function', { timeout: 15000 });

    const ok = await page.evaluate((j) => loadBookPayload(j, -1), payload);
    same('the book loads', ok, true);
    await page.waitForFunction(() => document.querySelectorAll('#editor .block').length > 0, { timeout: 5000 });
    await new Promise(r => setTimeout(r, 200));

    const got = await page.evaluate((ns) => {
        const blockOf = (re) => {
            const i = DocumentModel.blocks.findIndex(b => re.test(String(b.raw)));
            return { i, el: document.querySelector('#editor .block[data-model-index="' + i + '"]'), raw: i >= 0 ? String(DocumentModel.blocks[i].raw) : '' };
        };
        const cover = blockOf(/id="cov"/);
        const svg = cover.el && cover.el.querySelector('svg');
        const img = svg && svg.querySelector('image');
        const href = img ? (img.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || img.getAttribute('href') || '') : '';
        const map = blockOf(/viewBox="0 0 10 10"|viewbox="0 0 10 10"/i);
        const rect = map.el && map.el.querySelector('rect');
        const text = blockOf(/stays text/);
        return {
            coverRawPrefixed: /<\/?svg:/.test(cover.raw),
            coverSvgNs: svg ? svg.namespaceURI === ns : false,
            coverImageNs: img ? img.namespaceURI === ns : false,
            coverHref: href.replace(/^.*\/OEBPS\//, ''),
            coverTall: cover.el ? cover.el.getBoundingClientRect().height > 100 : false,
            mapRectNs: rect ? rect.namespaceURI === ns : false,
            text: text.el ? text.el.innerText.trim() : ''
        };
    }, SVG);
    same('the cover block holds no prefixed tag', got.coverRawPrefixed, false);
    same('<svg:svg> is drawn as an SVG element', got.coverSvgNs, true);
    same('<svg:image> is an SVG image', got.coverImageNs, true);
    same('and it asks for the cover picture', got.coverHref, 'Images/cover.jpg');
    same('the cover takes room on the page, not one empty line', got.coverTall, true);
    same('another prefix bound to the SVG namespace (s:) is drawn as SVG too', got.mapRectNs, true);
    same('"svg:svg" written in the text stays text', got.text.includes('It began with svg:svg in the text, which stays text.'), true);
});

// Justified text is hyphenated, and ragged-right is not.
//
// Only a browser can judge this, and it has to be judged by what was drawn. `hyphens: auto`
// is not an error when it does nothing -- it is simply inert without a language, so the CSS
// reads as switched on, the computed style agrees, and no word is ever broken. Asserting on
// getComputedStyle would pass in exactly the case worth catching.
//
// So the measurement is a long word in a column too narrow to hold it. Hyphenated, it
// breaks across lines and the paragraph is two lines tall; unhyphenated it stays whole and
// overflows on one. Line count is the visible difference between the feature working and
// appearing to.
/** Chrome with the dictionary TypoZen ships, put where the app puts it (SeedHyphenation), and the app's switch. */
const withHyphens = () => {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'typozen-hyph-'));
    fs.cpSync(path.join(appDir, 'hyphen-data'), path.join(profile, 'hyphen-data'), { recursive: true });
    process.on('exit', () => { try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { } });
    return { userDataDir: profile, ignoreDefaultArgs: ['--disable-component-update'], args: ['--no-sandbox', '--component-updater=url-source=http://127.0.0.1:9/'] };
};
group('Hyphens', { launch: withHyphens, wait: 1500, width: 1280 }, async ({ page, info, ok: assert }) => {
    /**
     * Height of one paragraph of a single long word, in a narrow box, in line boxes.
     *
     * Measured inside #editor so it inherits the real rules rather than a copy of them --
     * except for overflow-wrap, which .block sets to break-word and which would otherwise
     * answer the question for us. That rule breaks an overlong word at any character when it
     * cannot fit, so the probe read three lines whether hyphenation was on or off and the
     * suite could not tell the feature from its absence. Turning it off here leaves
     * hyphenation as the only thing that can break the word, which is the point.
     *
     * It is not a change to how the app wraps: a browser prefers a hyphenation opportunity to
     * an emergency break, so break-word still only catches words hyphenation cannot help.
     */
    const measure = (word) => {
        const ed = document.getElementById('editor');
        const p = document.createElement('p');
        p.className = 'block';
        p.textContent = word;
        p.style.width = '80px';
        p.style.margin = '0';
        p.style.overflowWrap = 'normal';
        p.style.wordBreak = 'normal';
        ed.appendChild(p);
        const lineH = parseFloat(getComputedStyle(p).lineHeight) || 20;
        const lines = Math.round(p.getBoundingClientRect().height / lineH);
        const style = getComputedStyle(p).hyphens;
        p.remove();
        return { lines, style };
    };

    await page.evaluate(() => loadMarkdownContent('# Hyphenation\n\nA paragraph.\n'));
    await settled(page);

    // A word English hyphenation definitely breaks, and long enough to clear the 6/3/3
    // limits set in typozen.css.
    const WORD = 'incomprehensibility';

    console.log('\n=== ragged right leaves words whole ===');
    await page.evaluate(() => handleCommand('view_profile:{"justify":0}'));
    await settled(page);
    const off = await page.evaluate(measure, WORD);
    info('hyphens: ' + off.style + ', "' + WORD + '" occupies ' + off.lines + ' line(s)');
    assert(off.style === 'manual', 'the computed value is manual when not justified');
    assert(off.lines === 1, 'the word is not broken (' + off.lines + ' line)');

    console.log('\n=== justified breaks them ===');
    await page.evaluate(() => handleCommand('view_profile:{"justify":1}'));
    await settled(page);
    const on = await page.evaluate(measure, WORD);
    info('hyphens: ' + on.style + ', "' + WORD + '" occupies ' + on.lines + ' line(s)');
    assert(on.style === 'auto', 'the computed value is auto when justified');
    // The real assertion: not what CSS says, but that the word actually broke.
    assert(on.lines > off.lines, 'the word is hyphenated across lines (' + off.lines + ' -> ' + on.lines + ')');

    console.log('\n=== and it goes back ===');
    console.log('\n=== a heading is left alone ===');
    // Where the first line ends, against the box: stretched, it reaches the edge.
    const short = await page.evaluate(() => ['p', 'h2'].map(tag => {
        const e = document.createElement(tag);
        e.className = 'block';
        e.textContent = 'one two three four five six seven eight nine ten eleven twelve';
        e.style.cssText = 'width:260px;margin:0;padding:0;font-size:16px;font-weight:400;letter-spacing:0';
        document.getElementById('editor').appendChild(e);
        const r = document.createRange();
        r.selectNodeContents(e);
        const lines = [...r.getClientRects()], box = e.getBoundingClientRect();
        const v = { lines: lines.length, gap: Math.round(box.right - lines[0].right), hyphens: getComputedStyle(e).hyphens };
        e.remove();
        return v;
    }));
    assert(short[0].lines > 1 && short[0].gap <= 1, 'control: a paragraph reaches the edge (' + JSON.stringify(short[0]) + ')');
    assert(short[1].lines > 1 && short[1].gap > 4 && short[1].hyphens === 'manual', 'a heading is not stretched or hyphenated (' + JSON.stringify(short[1]) + ')');
    await page.evaluate(() => handleCommand('view_profile:{"justify":0}'));
    await settled(page);
    const back = await page.evaluate(measure, WORD);
    info('hyphens: ' + back.style + ', ' + back.lines + ' line(s)');
    assert(back.lines === off.lines,
        'turning Justified off stops hyphenating too (' + back.lines + ')');

    console.log('\n=== the page declares a language, or none of it works ===');
    const lang = await page.evaluate(() => ({
        html: document.documentElement.lang,
        editor: document.getElementById('editor').getAttribute('lang')
    }));
    info('html lang="' + lang.html + '", #editor lang=' + JSON.stringify(lang.editor));
    assert(!!lang.html, 'the page declares a language for Markdown documents');
    assert(lang.editor === null,
        'and #editor does not override it until a book says otherwise');
});

await finish();
