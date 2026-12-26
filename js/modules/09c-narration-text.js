/* Read Aloud, narrators: numbers, tags and cues -- what a piece of text is told and says. */

/** What one piece is told. A bracket written [x] is added to the voice's usual instruction (the
 *  cast box, or `standing`, the narrator's) and the cue words follow; [[x]] replaces both. With
 *  cues on, the speech tag's words are added: "said", "asked" and "told" are not, nor who was
 *  spoken to ("told him angrily" is "angrily", "said to her brother" is nothing), nor a word that
 *  is no instruction on its own ("again", "then"). A stock punctuation cue stays a direction for
 *  the narrator, so the cue wording still wraps it; a voiced line has it added to its instruction
 *  instead. The instruction is joined as a clause: "Read it plainly." and "quietly" make "Read it
 *  plainly, quietly", never "plainly., quietly". */
function cueInstruction(p, cuesOn, standing) {
    const own = (p.instruction || '').trim();
    const dir = (p.direction || '').trim();
    const stock = dir === 'thought' || dir === 'emphatic' || dir === 'breaking off';
    const filler = /^(?:then|and|but|again|too|also|now|so|finally)$/i;
    const tagWords = s => {
        s = s.replace(/[()]/g, ' ').replace(new RegExp('\\b(?:say|says|said|ask|asks|asked|tell|tells|told|reply|replies|replied|answer|answers|answered|add|adds|added|continue|continues|continued|begin|begins|began|respond|responds|responded|repeat|repeats|repeated|remark|remarks|remarked|explain|explains|explained|state|states|stated)\\b' +
            '(?:\\s+(?:him|her|them|me|us|you)\\b)?' +
            '(?:\\s+to\\s+(?:(?:the|a|an|his|her|their|my|your|our|its)\\s+)?[A-Za-z\'’-]+)?', 'ig'), ' ');
        let words = s.replace(/\s+/g, ' ').replace(/^[\s,:;.]+|[\s,:;.]+$/g, '').trim();
        for (let was = ''; was !== words;) {
            was = words;
            const parts = words.split(/([\s,;:]+)/);
            if (parts.length && filler.test(parts[0])) parts.splice(0, 2);
            if (parts.length && filler.test(parts[parts.length - 1])) parts.splice(-2, 2);
            words = parts.join('').replace(/^[\s,:;.]+|[\s,:;.]+$/g, '').trim();
        }
        return words;
    };
    const addClause = (base, words) => {
        base = String(base || '').trim().replace(/[\s,;:]+$/, '');
        if (!base) return words;
        if (/(^|[^.])\.$/.test(base)) base = base.slice(0, -1);           // one full stop, not an ellipsis
        if (/[.!?…]["'”’)\]]*$/.test(base)) return base + ' ' + words.charAt(0).toUpperCase() + words.slice(1);
        return base + ', ' + words;
    };
    const phrase = cuesOn && dir && !stock ? tagWords(dir) : '';
    // A voiced line's punctuation cue ("Wait—" is "breaking off") is added to its instruction, as
    // tag words are. Sent as a direction it was wrapped in "Voice the lines in quotation marks as
    // breaking off." -- and a voiced line has no quotation marks; by ear it did nothing (2026-10-10).
    const voicedStock = cuesOn && p.role === 'dialogue' && (dir === 'emphatic' || dir === 'breaking off');
    // One notation (README, "Local instructions"): [words] are added to the speaker's instruction --
    // their cast box, or the narrator's -- and the cue words still follow; [[words]] override both.
    if (p.bracket && own) {
        if (p.soft !== true) return { instruction: own, direction: '' };
        const box = p.role === 'dialogue' ? String(p.box || '').trim() : String(standing || '').trim();
        const base = addClause(box, own);
        if (phrase) return p.role === 'dialogue' ? { instruction: addClause(base, phrase), direction: '' } : { instruction: base, direction: phrase };
        if (voicedStock) return { instruction: addClause(base, dir), direction: '' };
        return { instruction: base, direction: cuesOn && stock ? dir : '' };
    }
    if (phrase) {
        // A voiced line is the quotation alone: the tag's words are its instruction. A piece the
        // narrator reads has narration around the quotation, so the words go as a cue, which the
        // narrator wraps in the cue wording ("Voice the lines in quotation marks as whispered.")
        // after the standing instruction. Sent bare, "whispered" whispered the whole paragraph:
        // 65% of the narration's loudness against 114% wrapped (Breeze, 2026-10-10).
        if (p.role === 'dialogue') return { instruction: addClause(own, phrase), direction: '' };
        return { instruction: own, direction: phrase };
    }
    // A tag with nothing left to say ("asked her again") is no cue; only a stock one is sent.
    if (voicedStock) return { instruction: addClause(own, dir), direction: '' };
    return { instruction: own, direction: cuesOn && stock ? dir : '' };
}

/**
 * A tag's own strength -- [sad:9], [[shouts loudly:9]], Anna [whispers softly:9] said -- taken out
 * of the text and the instruction before either is sent, and sent as the piece's strength. One
 * number per piece: the last one written wins. Qwen has no strength and ignores it; Breeze uses it
 * in place of Narrator Manager' Emotion strength (tools/breeze-narrator/sidecar.py, translate).
 * Out of range is the narrator's to clamp (1 to 10).
 */
function takeStrength(text, instruction) {
    let strength = 0;
    const t = String(text || '').replace(/\[([^\]\n]*?[A-Za-z][^\]\n]*?)\s*:\s*(\d+(?:\.\d+)?)\s*\]/g,
        (m, word, n) => { strength = parseFloat(n); return '[' + word + ']'; });
    const i = String(instruction || '').replace(/([A-Za-z])\s*:\s*(\d+(?:\.\d+)?)(?=\s*(?:[,.;]|$))/g,
        (m, ch, n) => { strength = parseFloat(n); return ch; });
    return { text: t, instruction: i, strength: strength };
}

/**
 * How narration is cut up, and why (docs/archive/qwen-tts-plan.md, 3c, 3e and 3g).
 *
 * A paragraph is one piece, so its intonation carries across its sentences. Only a paragraph
 * longer than the cap is split, at sentence ends.
 *
 * Except at the start of a reading. A batch takes as long as its
 * LONGEST piece, whatever else is in it (26 batches measured, 2026-09-24), so one long opening
 * paragraph meant two minutes of silence. The opening batch is therefore cut into sentences,
 * and each later batch may hold pieces only as long as the audio already queued can cover
 * while it renders -- growing back to whole paragraphs within a few batches. See
 * graduatedBatches.
 *
 * (Short pieces were once banned because VoiceDesign invented the speaker afresh for every
 * piece, so each boundary could change the voice. Every piece is now read with the chosen
 * voice-print, so a boundary costs some flow between sentences, not the voice. The faster
 * start was chosen over that flow on 2026-09-24.)
 *
 * Batches start where reading starts. The narrator caches each piece on its own and never
 * renders one it already has, so a restart, a replay or a page rendered ahead reuses what
 * exists whichever batch made it. (Batches used to be fixed groups of eight blocks so that
 * a re-render matched the cache exactly. Starting near the end of a group then rendered the
 * whole group, mostly unheard, and waited for the next: 117s to first sound.)
 */
// Pieces asked for in one request. Qwen renders a batch at once, in about the time of its longest
// piece, so 8. Breeze renders one piece after another, so a batch of 8 made the first sound wait
// for all of them (17.8s, 2026-10-08): the host sends batch 1 for it.
let NARRATION_BATCH = 8;
const NARRATION_PIECE_CAP = 400;    // characters; only longer paragraphs are split
const NARRATION_OPENING_CAP = 90;   // characters per piece in the opening batch: ~20s to first sound

/**
 * Numbers as words, for the Qwen narrator (British English).
 *
 * The narrator turns digits into sound itself and gets them wrong: "£86,000 - £117,800" came
 * out as "eighty six thousand pounds nine hundred seventeen thousand eight hundred" in one
 * voice and "...minus one hundred seventeen thousand eight hundred twenty" in another (Ed,
 * 2026-09-26), with "Pay Range:" right in front of it. The Windows voices run a normaliser of
 * their own first and read it correctly; this is that step for the narrator. Only what is
 * spoken changes, never the text.
 *
 * Amounts (£ $ €, with k / m / bn), ranges between numbers ("to"), dates and ordinals, times,
 * percentages, decimals, years where the words around them say they are years, and plain
 * numbers. Left alone: anything joined to letters (A4, COVID-19, mp3), numbers with a leading
 * zero (phone numbers, "01"), and dotted versions (0.6.8). One self-contained function so
 * tests/speak-numbers-selftest.mjs can run it as it is.
 */
function speakNumbers(text) {
    if (!text || !/\d/.test(text)) return text;
    // A bracket is a tag, not speech: in [sad:9] the 9 is a strength (takeStrength), and turned into
    // "nine" first it was neither read as one nor taken out -- Breeze was sent "[sad:nine]" (2026-10-09).
    if (/\[[^\]\n]*\d[^\]\n]*\]/.test(text))
        return String(text).split(/(\[[^\]\n]*\])/).map((part, i) => i % 2 ? part : speakNumbers(part)).join('');
    const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
        'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
    const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
    const SCALES = ['', 'thousand', 'million', 'billion', 'trillion'];
    const MONTHS = 'January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec';
    const FULL_MONTH = { Jan: 'January', Feb: 'February', Mar: 'March', Apr: 'April', Jun: 'June', Jul: 'July',
        Aug: 'August', Sep: 'September', Sept: 'September', Oct: 'October', Nov: 'November', Dec: 'December' };
    const month = (m) => FULL_MONTH[m] || m;

    const under100 = (n) => n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? '-' + ONES[n % 10] : '');
    const under1000 = (n) => {
        const h = Math.floor(n / 100), r = n % 100;
        if (!h) return under100(r);
        return ONES[h] + ' hundred' + (r ? ' and ' + under100(r) : '');
    };
    const cardinal = (n) => {
        if (n === 0) return 'zero';
        const groups = [];
        while (n > 0) { groups.push(n % 1000); n = Math.floor(n / 1000); }
        const parts = [];
        for (let i = groups.length - 1; i >= 0; i--) {
            const g = groups[i];
            if (!g) continue;
            // British: "one thousand and five" -- a last group under a hundred after a larger one.
            parts.push((i === 0 && g < 100 && groups.length > 1 ? 'and ' : '') + under1000(g) + (SCALES[i] ? ' ' + SCALES[i] : ''));
        }
        return parts.join(' ');
    };
    const ordinal = (n) => {
        const w = cardinal(n);
        const m = w.match(/^(.*?)([a-z]+)$/);
        const IRREG = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };
        const last = m[2];
        return m[1] + (IRREG[last] || (/y$/.test(last) ? last.slice(0, -1) + 'ieth' : last + 'th'));
    };
    const year = (n) => {
        if (n === 2000) return 'two thousand';
        if (n > 2000 && n < 2010) return 'two thousand and ' + ONES[n - 2000];
        const hi = Math.floor(n / 100), lo = n % 100;
        if (lo === 0) return under100(hi) + ' hundred';
        return under100(hi) + ' ' + (lo < 10 ? 'oh ' + ONES[lo] : under100(lo));
    };
    const toNumber = (s) => Number(String(s).replace(/,/g, ''));
    // A number as words: integers, and decimals read digit by digit after "point".
    const numberWords = (s) => {
        const [whole, frac] = String(s).replace(/,/g, '').split('.');
        const w = whole.length > 15 ? whole.split('').map(d => ONES[+d]).join(' ') : cardinal(Number(whole));
        return frac ? w + ' point ' + frac.split('').map(d => ONES[+d]).join(' ') : w;
    };
    const NUM = '(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?';
    // Not joined to letters, other digits, a dot or a hyphen on either side.
    const START = '(?<![\\w.,\\-–—£$€])(?!0\\d)';
    const END = '(?![\\w]|[.,]\\d|\\s*[-–—]\\s*\\d)';
    let t = text;

    // Times: 12pm, 9:30 am, 12:30.
    t = t.replace(new RegExp(START + '(\\d{1,2})(?::(\\d{2}))?\\s?(am|pm|a\\.m\\.|p\\.m\\.)(?![\\w])', 'gi'), (m, h, mm, ap) => {
        const hh = +h, min = mm ? +mm : 0;
        if (hh > 24 || min > 59) return m;
        const minutes = mm ? (min === 0 ? '' : ' ' + (min < 10 ? 'oh ' + ONES[min] : under100(min))) : '';
        return cardinal(hh) + minutes + (/^a/i.test(ap) ? ' a.m.' : ' p.m.');
    });
    t = t.replace(new RegExp(START + '(\\d{1,2}):(\\d{2})(?![\\w:]|[.,]\\d)', 'g'), (m, h, mm) => {
        const hh = +h, min = +mm;
        if (hh > 24 || min > 59) return m;
        return cardinal(hh) + ' ' + (min === 0 ? "o'clock" : min < 10 ? 'oh ' + ONES[min] : under100(min));
    });

    // Ranges: a dash between two numbers or amounts is "to" -- "£86,000 - £117,800". Not in a
    // chain of three or more (phone numbers), and the currency of the first carries to the second.
    t = t.replace(new RegExp(START + '([£$€]\\s?)?(' + NUM + ')(\\s?(?:k|m|bn)\\b|%)?\\s*[-–—]\\s*([£$€]\\s?)?((?!0\\d)' + NUM + ')(?![\\w]|[.,]\\d|\\s*[-–—]\\s*\\d)', 'g'),
        (m, c1, a, s1, c2, b) => (c1 || '') + a + (s1 || '') + ' to ' + (c2 || c1 || '') + b);

    // Amounts: £86,000, £1.50, $3.99, €20, £2m, £3.5bn, £40k, £2 million.
    const UNIT = { '£': ['pound', 'pounds', 'pence'], '$': ['dollar', 'dollars', 'cents'], '€': ['euro', 'euros', 'cents'] };
    t = t.replace(new RegExp(START + '([£$€])\\s?(' + NUM + ')(?:\\s?(k|m|bn)\\b|\\s(thousand|million|billion)\\b)?', 'g'), (m, c, n, short, word) => {
        const u = UNIT[c];
        const scale = short ? { k: 'thousand', m: 'million', bn: 'billion' }[short.toLowerCase()] : word;
        if (scale) return numberWords(n) + ' ' + scale + ' ' + u[1];
        const [whole, frac] = n.replace(/,/g, '').split('.');
        const main = cardinal(Number(whole)) + ' ' + (Number(whole) === 1 ? u[0] : u[1]);
        if (frac && frac.length === 2 && +frac > 0) return main + ' ' + under100(+frac);
        return frac ? numberWords(n) + ' ' + u[1] : main;
    });

    // Dates: "7th September 2026" -> "the seventh of September, twenty twenty-six";
    // "September 7, 2026" -> "September the seventh, twenty twenty-six".
    t = t.replace(new RegExp(START + '(\\d{1,2})(?:st|nd|rd|th)?\\s+(' + MONTHS + ')\\b\\.?(?:,?\\s+(\\d{4})(?![\\w]))?', 'g'), (m, d, mo, y) => {
        if (+d < 1 || +d > 31) return m;
        return 'the ' + ordinal(+d) + ' of ' + month(mo) + (y ? ', ' + year(+y) : '');
    });
    t = t.replace(new RegExp('\\b(' + MONTHS + ')\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?![\\w:])(?:,?\\s+(\\d{4})(?![\\w]))?', 'g'), (m, mo, d, y) => {
        if (+d < 1 || +d > 31) return m;
        return month(mo) + ' the ' + ordinal(+d) + (y ? ', ' + year(+y) : '');
    });
    t = t.replace(new RegExp('\\b(' + MONTHS + ')\\s+(\\d{4})(?![\\w])', 'g'), (m, mo, y) => month(mo) + ' ' + year(+y));

    // Ordinals: 1st, 22nd, 103rd.
    t = t.replace(new RegExp(START + '(\\d{1,9})(st|nd|rd|th)\\b', 'gi'), (m, n) => ordinal(+n));

    // Percentages.
    t = t.replace(new RegExp(START + '(' + NUM + ')\\s?%', 'g'), (m, n) => numberWords(n) + ' per cent');

    // Years, where the words before say so: "in 1990", "from 1990 to 1995", "(2019)".
    t = t.replace(new RegExp('(\\b(?:in|since|until|till|by|from|to|of|during|year|circa|c\\.|early|late|mid|and)\\s+|\\()(1[0-9]\\d{2}|20\\d{2})(?![\\w]|[.,]\\d)', 'gi'),
        (m, before, y) => before + year(+y));

    // Everything else that is a number on its own.
    t = t.replace(new RegExp(START + '(' + NUM + ')' + END, 'g'), (m, n) => numberWords(n));
    return t;
}

/** A paragraph's text as the narrator should hear it: numbers as words (speakNumbers). */
function narrationText(p) {
    return p.skip ? '' : oneNotation(speakNumbers(String(p.text || '').trim()));
}

/** A paragraph as one piece, or several at sentence ends when it is over the cap. */
function blockPieces(text) {
    if (text.length <= NARRATION_PIECE_CAP) return [text];
    const sentences = text.match(/[^.!?…]+[.!?…]+["'”’)\]]*\s*|[^.!?…]+$/g) || [text];
    const out = [];
    let cur = '';
    for (const s of sentences) {
        if (cur && cur.length + s.length > NARRATION_PIECE_CAP) { out.push(cur.trim()); cur = ''; }
        cur += s;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
}

/**
 * The built-in moods stay in the spoken text. CustomVoice and VoiceDesign perform them as the
 * line is said; rewriting one into an instruction and deleting it is what made them stop. A mood
 * at the front of a piece is repeated on later pieces of the same split, because each piece is a
 * separate generation.
 */
const SPAN_TAG = /^(?:excited|sad|angry|amazed|serious|sarcastic|curious|mischievously|crying|panicked|tired|asmr|singing|whispers|very slowly|very fast|like dracula|deep and loud shouting)$/i;
/**
 * One of the built-in moods, [sad] (a strength, [sad:9], allowed): kept in the text, where the
 * narrator turns it into the delivery from there on. Square brackets are the instruction channel;
 * sounds are not written in them (Ed, 2026-10-11): a Performative Audio Cue is written in round
 * brackets, (giggles), which nothing here touches and Breeze performs. [laughing] is an instruction
 * like any other words. (In an ePub the Breeze sidecar still performs the seven sound
 * words it finds in square brackets: there they are the book's text.)
 */
function isModelTag(inner) {
    const word = String(inner || '').replace(/\s*:\s*\d+(?:\.\d+)?\s*$/, '').trim();
    return SPAN_TAG.test(word);
}

/**
 * The text with every bracket, [tag] or [[tag]], blanked to spaces of the same length, for
 * finding sentence ends and speech tags. A full stop inside a bracket does not end the
 * sentence: "[[Read it plainly. Speak softly]]" is one instruction, and none of a bracket's
 * words are a speech tag.
 */
function blankBrackets(text) {
    // A title's full stop does not end a sentence: '"Well," said Mrs. Gardiner, "but..."' -- the
    // second half was given to "Gardiner", not Mrs Gardiner. Same length, so positions still match.
    return String(text || '').replace(/\[\[[^\]\n]*\]\]|\[[^\]\n]*\]/g, m => ' '.repeat(m.length))
        .replace(/\b(Mr|Mrs|Ms|Dr|St|Mt|Prof|Rev|Capt|Col|Gen|Lt|Sgt|Mme|Mlle|Messrs)\./g, '$1\u00B7');
}

/**
 * The quotations of a paragraph, as a fresh global regex. Double quotes, straight or curly; a
 * paragraph with none uses single curly quotes, as British editions do ('‘We have to go,’ Tom
 * said.' -- Stephen Baxter's Xeelee books have 28,000 of them and no double ones). A ’ followed
 * by a letter is an apostrophe ("It’s"), not the quotation's end. Singles inside a paragraph
 * with double quotes are quotations within dialogue, and stay part of it.
 */
const DOUBLE_QUOTE = /[“"][^”"]+[”"]/;
function quoteRegex(text) {
    return DOUBLE_QUOTE.test(blankBrackets(text)) ? /[“"]([^”"]+)[”"]/g
        : /‘((?:[^‘’\n]|’(?=[A-Za-z]))+)’(?![A-Za-z])/g;
}

/**
 * Whether brackets in the text can be instructions. Not in an ePub: nobody can write a tag into
 * one, so every bracket there is the book's own words -- Alice's "[later editions continued as
 * follows ...]" was taken as an instruction and never read. Reading and Find characters set it
 * from the document; Try it, whose text is the reader's own, always honours tags.
 */
let _narrTags = true;
function narrTagsFor(doc) {
    _narrTags = !(doc && doc.kind === 'epub');
}

/**
 * One notation (Ed, 2026-10-10): in text the reader writes, a bracket of their own words means
 * exactly what [[...]] means, wherever it is -- so it is turned into one before anything reads
 * the text, and the two cannot behave differently. The built-in moods ([sad], [sad:9]) stay
 * single, in the text. In an ePub nothing changes: its brackets are the book's text.
 */
function oneNotation(text) {
    // A built-in mood is the same in double brackets: [[sad]] is [sad].
    const s = String(text || '').replace(/\[\[([^\[\]\n]+)\]\]/g, (all, inner) => isModelTag(inner) ? '[' + inner + ']' : all);
    // In an ePub a double bracket is the book's text, read exactly as a single one is.
    if (!_narrTags) return s.replace(/\[\[([^\[\]\n]+)\]\]/g, '[$1]');
    return s.replace(/(?<!\[)\[([^\[\]\n]+)\](?!\])/g, (all, inner) =>
        isModelTag(inner) || !inner.trim() ? all : '[[' + SOFT + inner + ']]');
}
/** Marks a [[tag]] that was written [tag]: added to the speaker's instruction, not overriding it. */
const SOFT = '\u0001';
function splitSoft(tag) {
    const s = String(tag || '');
    return s.charAt(0) === SOFT ? { text: s.slice(1).trim(), soft: true } : { text: s, soft: false };
}

function doubleTag(text) {
    if (!_narrTags) return '';
    const all = (String(text || '').match(/\[\[[^\]\n]+\]\]/g) || []).map(m => m.slice(2, -2).trim()).filter(Boolean);
    const hard = all.filter(x => x.charAt(0) !== SOFT);
    if (hard.length) return hard[0];
    const soft = all.map(x => x.slice(1).trim()).filter(Boolean);
    if (soft.length) return SOFT + soft.join(', ');
    const m = /\[\[([^\]\n]+)\]\]/.exec(String(text || ''));
    return m && m[1].trim() ? m[1].trim() : '';
}
function stripDoubles(text) {
    // In an ePub a double bracket is the book's text, read as a single one is.
    if (!_narrTags) return String(text || '');
    return String(text || '').replace(/\[\[[^\]\n]*\]\]/g, ' ')
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/[ \t]+([,:.!?])/g, '$1');
}
/** One space either side of a bracket that was glued to a word. Existing spaces stay. */
function padBracketTags(text) {
    return String(text || '')
        .replace(/(\S)(\[[^\]\n]+\])/g, '$1 $2')
        .replace(/(\[[^\]\n]+\])(\S)/g, '$1 $2');
}
/** Later pieces of one split keep a span tag that opened the first piece. */
function carrySpan(pieces) {
    if (!pieces.length) return pieces;
    const m = /^\s*\[([^\]\n]+)\]/.exec(pieces[0]);
    if (!m || !SPAN_TAG.test(m[1].trim())) return pieces;
    const tag = '[' + m[1].trim() + ']';
    return pieces.map(function (p, i) {
        if (i === 0 || /^\s*\[/.test(p)) return p;
        return tag + ' ' + p;
    });
}

/**
 * Direction (docs/archive/qwen-tts-plan.md 4, slice 3): how the spoken lines in a piece should sound,
 * read from the text around them. '' is plain narration, the narrator's standing style.
 *
 * Per paragraph rather than per utterance. Fiction gives each speaker their own paragraph --
 * the line, the "she snapped", the gesture -- so the paragraph is the unit a direction belongs
 * to, and keeping it whole keeps the intonation that runs across its sentences. Cutting out
 * "he said." to voice it apart would lose that and leave fragments too short to sound right.
 *
 * The speech tag's own words are the cue. "Anna shouts, speaks loudly, forcefully, fast"
 * is that clause with the name left out, not a stock phrase. "Said", "asked" and "told"
 * add nothing. Failing a tag, the line's own punctuation. Only outside the quotes, so a
 * character saying "whispered" is not a whisper.
 */
function cuePhrase(clause, who) {
    let s = String(clause || '').replace(/\u00B7/g, '.').replace(/\[\[[^\]\n]*\]\]/g, ' ').replace(/\[[^\]\n]*\]/g, ' ');
    // Another clause is someone else's: '"Go," Anna said, and Tom nodded.' is told nothing of Tom.
    s = s.split(/,\s*(?:and|but|then|while|as)\b/i)[0];
    // Whom a word is aimed at goes with its preposition: "said to Anna" is nothing, "turning to Anna" is "turning".
    s = s.replace(/\b(?:to|at|toward|towards|with|on|onto|into|for|from|past|behind|beside|over|under|about|by)\s+(?:(?:his|her|their|my|your|our)\s+[a-z][\w’'-]*|[A-Z][\w’'-]*(?:\s+[A-Z][\w’'-]*)*|him|her|them|me|us)\b/g, ' ');
    // Before the speech verb stands the speaker -- "the banker said" -- not how it was said; an
    // adverb there is kept: "Anna sadly said" is "sadly".
    const verb = /\b(said|says|asked|asks|replied|answered|cried|called|whispered|murmured|muttered|shouted|yelled|snapped|hissed|growled|barked|roared|screamed|sneered|rumbled|pleaded|begged|demanded|insisted|stammered|added|continued|began|told)\b/i.exec(s);
    if (verb && verb.index > 0) {
        const lead = s.slice(0, verb.index);
        if (lead.trim().split(/\s+/).length <= 4) s = (lead.match(/\b\w+ly\b/g) || []).join(' ') + ' ' + s.slice(verb.index);
    }
    const words = s.split(/\s+/).map(function (w) {
        return w.replace(/^[^A-Za-z0-9'’]+|[^A-Za-z0-9'’]+$/g, '');
    }).filter(Boolean);
    const drop = [];
    if (who) String(who).split(/\s+/).forEach(function (w) { if (w) drop.push(w); });
    if (words.length && (looksLikeName(words[0]) || isPronoun(words[0]))) drop.push(words[0]);
    if (words.length > 1 && (looksLikeName(words[words.length - 1]) || isPronoun(words[words.length - 1]))) drop.push(words[words.length - 1]);
    // Right after the verb: who speaks ('said Tom, turning away') or who is spoken to.
    for (let i = 1; i < words.length; i++) {
        if (SPEECH_VERB.test(words[i - 1]) && (looksLikeName(words[i]) || isPronoun(words[i]))) drop.push(words[i]);
    }
    drop.forEach(function (w) {
        s = s.replace(new RegExp('\\b' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'ig'), ' ');
    });
    s = s.replace(/\s+/g, ' ').replace(/^[\s,:;.]+|[\s,:;.]+$/g, '').trim();
    const left = s.split(/[^A-Za-z'’]+/).filter(function (w) {
        return w && !/^(say|says|said|ask|asks|asked|tell|tells|told|reply|replies|replied|answer|answers|answered|add|adds|added|continue|continues|continued|begin|begins|began|respond|responds|responded|repeat|repeats|repeated|remark|remarks|remarked|explain|explains|explained|state|states|stated)$/i.test(w);
    });
    return left.length ? s : '';
}

// A speech tag after a quote: "Anna snapped", "she whispered". Not the next sentence.
const SPEECH_TAG = /^\s*(\S+\s+){0,3}?(said|asked|replied|protested|continued|began|added|told|cried|called|answered|admitted|agreed|whispered|murmured|muttered|shouted|yelled|snapped|hissed|laughed|sighed|gasped|wept|sobbed|pleaded|begged|demanded|insisted|stammered|growled|barked|roared|screamed)\b/i;

/**
 * The words around one quotation that can colour it. The lead-in is the same sentence only,
 * back to the previous full stop. What follows counts only when it is still that sentence:
 * "she whispered", or "Anna snapped". "Anna was quietly snoring" is the next sentence.
 */
function quoteCueTag(text, index, length) {
    text = blankBrackets(text);
    const before = text.slice(Math.max(0, index - 80), index).split(/[.!?…”"’]\s/).pop() || '';
    const after = text.slice(index + length, index + length + 80).split(/[.!?…“"‘]/)[0] || '';
    const parts = [before];
    if (/^\s*[a-z]/.test(after) || SPEECH_TAG.test(after)) parts.push(after);
    return parts.join(' ');
}

function narrationDirection(text, para) {
    // Quote marks inside a bracket ([[say "hush" softly]]) do not make a quotation.
    const plain = blankBrackets(text);
    const quotes = plain.match(quoteRegex(plain)) || [];
    if (!quotes.length) {
        // Mostly italic and no dialogue: a character's thought, in most novels.
        const italic = (para && para.italics) || 0;
        if (italic && italic >= 0.7 * text.length) return 'thought';
        return '';
    }
    // Only the tag touching each quotation -- '"...," the drone muttered' -- back to the last
    // sentence end before it and on to the next after it. Searching the whole paragraph made
    // "quietly snoring" a soft line, and a king who screams later in the paragraph turned his
    // captor's calm words into a shout.
    // A tag is part of the quotation's sentence: after it, lowercase ('" the drone muttered')
    // or a name then a speech verb ('" Ferbin protested angrily'); before it, a clause that
    // leads in with a comma or colon. The next sentence is not a tag -- '"Hmm." She relaxed
    // and was quietly snoring' is not a soft line.
    const tags = [];
    const re = quoteRegex(plain);
    let m;
    while ((m = re.exec(plain))) {
        const before = plain.slice(Math.max(0, m.index - 60), m.index).split(/[.!?…”"’]\s/).pop();
        if (/[,:]\s*$/.test(before)) tags.push(before);
        const after = plain.slice(m.index + m[0].length, m.index + m[0].length + 60).split(/[.!?…“"‘]/)[0];
        if (/^\s*[a-z]/.test(after) || SPEECH_TAG.test(after)) tags.push(after);
    }
    const phrases = [];
    tags.forEach(function (tag) {
        const phrase = cuePhrase(tag, '');
        if (phrase && phrases.indexOf(phrase) < 0) phrases.push(phrase);
    });
    if (phrases.length) return phrases.join(', ');
    const spoken = quotes.join(' ');
    if (/!/.test(spoken)) return 'emphatic';
    if (/(—|–|\.\.\.|…)\s*[”"’]/.test(spoken)) return 'breaking off';
    return '';
}

