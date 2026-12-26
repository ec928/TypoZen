/* Read Aloud, narrators: who speaks each quotation, and the cast (Narrator Manager). */

/**
 * Cast (slice 4): who speaks each quotation. A capitalised name within eight words of the
 * quotation, outside it, is the speaker. A speech verb in those words changes which name:
 * the name before the verb speaks ("Jill told Paul" is Jill; Paul was spoken to), and
 * "... said Jill" still counts because nobody is named before the verb. With no verb, the
 * nearer name wins. Commas and colons are not required.
 *
 * A character is keyed by their whole name, lower case: "Mr Bennet" and "Mrs Bennet" are two
 * people, "the King" is "king". A name is matched to the cast whole, else by its last word when
 * only one character has it: "Loesp" is "tyl Loesp" (castKey). A pronoun only resolves when the paragraph names
 * exactly one known speaker; otherwise the line stays with the narrator, which never sounds
 * wrong, where a line in the wrong character's voice would. An untagged line in an unbroken
 * run of dialogue goes to whoever spoke two paragraphs before.
 */
// Sentence words that are capitalised and are not people. Without this, "After" would be
// a character whenever it was the only capital word near a quotation.
const NOT_A_NAME = /^(Again|After|Then|But|And|When|While|Before|Once|Suddenly|However|Meanwhile|Later|Soon|Still|There|Here|Yes|No|Oh|Well|Now|So|Yet|Thus|Therefore|Perhaps|Maybe|He|She|It|They|We|You|I|The|A|An|This|That|These|Those|His|Her|Its|Their|My|Your|Our|Me|Him|Them|Us|In|On|At|From|With|Without|For|Of|To|By|As|Into|Across|Behind|Beside|Outside|Inside|If|Though|Although|Because|Since|Until|Even|Only|Just|Not|All|Some|Every|Each|Both|What|Why|How|Where|Who|Which|Someone|Something|Nothing|Nobody|Everyone|Everything|Somewhere)$/;
// Dialogue tags only. "talked" is not one: "Bob talked, then Jill said" is Jill.
const SPEECH_VERB = /^(say|says|said|ask|asks|asked|reply|replies|replied|protested|continued|began|added|tell|tells|told|cried|call|calls|called|answered|admitted|agreed|whispered|murmured|muttered|shouted|yelled|snapped|hissed|laughed|sighed|gasped|wept|sobbed|pleaded|begged|demanded|insisted|stammered|growled|barked|roared|screamed|announced|explained|observed|remarked|suggested|warned|retorted|exclaimed|responded|conceded|repeated|interrupted|breathed)$/i;

const FAMILY_RELATION = /^(mother|father|mom|mum|dad|parent|parents|wife|husband|spouse|sister|brother|sibling|siblings|daughter|son|child|children|grandmother|grandfather|grandma|grandpa|aunt|uncle|cousin|niece|nephew)$/i;
const RELATION_NOUN = /^(mother|father|mom|mum|dad|parent|parents|wife|husband|spouse|sister|brother|sibling|siblings|daughter|son|child|children|grandmother|grandfather|grandma|grandpa|aunt|uncle|cousin|niece|nephew|friend|companion|servant|maid|butler|valet|master|mistress|boss|secretary|assistant|guard|captain|soldier|officer|general|doctor|nurse|lawyer|teacher|student|pupil|apprentice|follower|disciple|host|hostess|guest|visitor|neighbor|neighbour|colleague|partner|ally|enemy|rival|captor|captive|peer|associate|clerk|driver|cook|housekeeper|retainer|henchman|agent|representative|delegate|envoy|messenger|successor|predecessor|woman|man|lady|girl|boy|person|people)$/i;

function isPossessive(word) {
    return /^[A-Z][A-Za-z'’-]*[’']s$/i.test(word) || /^[A-Z][A-Za-z'’-]*s[’']$/i.test(word);
}

function isRelationPhrase(who) {
    if (!who) return false;
    const norm = who.replace(/^the\s+/i, '').trim().replace(/[’']s$/, '').replace(/\s+/g, ' ').toLowerCase();
    if (_narrCastAliases && _narrCastAliases[norm]) return false;
    const parts = who.trim().split(/\s+/);
    const last = parts[parts.length - 1];
    if (FAMILY_RELATION.test(last)) return true;
    if (parts.length > 1 && (isPossessive(parts[0]) || /^(his|her|their|my|your|our)$/i.test(parts[0])) && RELATION_NOUN.test(last)) {
        return true;
    }
    return false;
}

function quoteWords(text) {
    // A line instruction sits in brackets beside the name. Its words are not part of
    // the eight-word window, or a long instruction would hide the speaker.
    return String(text || '').replace(/\[\[[^\]\n]*\]\]/g, ' ').replace(/\[[^\]\n]*\]/g, ' ').split(/\s+/).map(function (w) {
        return w.replace(/^[^A-Za-z0-9'’]+|[^A-Za-z0-9'’]+$/g, '');
    }).filter(Boolean);
}

function looksLikeName(word) {
    return /^[A-Z][A-Za-z'’-]{1,}$/.test(word) && !NOT_A_NAME.test(word);
}

function isPronoun(word) {
    return /^(he|she|it|they|we|you|i)$/i.test(word);
}

function nameSpan(words, idx) {
    let a = idx, b = idx;
    while (a > 0 && looksLikeName(words[a - 1])) a--;
    while (b + 1 < words.length && looksLikeName(words[b + 1])) b++;
    return words.slice(a, b + 1).join(' ');
}

// A name straight after one of these is who something was done to, not who did it.
const OBJECT_MARK = /^(?:to|at|toward|towards|with|on|onto|into|for|from|past|behind|beside|over|under|after|about|by|of)$/i;

/**
 * Who a sentence is about: its first name or pronoun that does not follow OBJECT_MARK.
 * "Tom turned to Anna." is Tom; "Looking at Tom, Anna smiled." is Anna; "She glared at Tom."
 * is "She". Null when every name in it is an object ("The old man turned to Anna.").
 */
function sentenceSubject(sentence) {
    const words = quoteWords(sentence);
    for (let i = 0; i < words.length; i++) {
        if (i > 0 && OBJECT_MARK.test(words[i - 1])) continue;
        // "Looking at Tom," "Smiling," "Suddenly": an opening participle or adverb, not a name.
        if (i === 0 && /^[A-Z][a-z]{3,}(?:ing|ed|ly)$/.test(words[0]) && /^[a-z]/.test(words[1] || '')) continue;
        if (isPronoun(words[i])) return words[i];
        if (looksLikeName(words[i])) {
            if (isPossessive(words[i])) {
                if (i + 1 < words.length && /^voices?$/i.test(words[i + 1])) {
                    return nameSpan(words, i).replace(/[’']s$/i, '').replace(/s[’']$/i, 's');
                }
                if (i + 1 < words.length && (RELATION_NOUN.test(words[i + 1]) || (i + 2 < words.length && RELATION_NOUN.test(words[i + 2])))) {
                    const rel = RELATION_NOUN.test(words[i + 1]) ? words[i + 1] : words[i + 2];
                    return nameSpan(words, i) + ' ' + rel;
                }
                continue;
            }
            return nameSpan(words, i);
        }
    }
    return null;
}
/** The sentence that ends where `head` ends, brackets blanked. */
function lastSentence(head) {
    const parts = blankBrackets(head).replace(/\s+$/, '').split(/[.!?…]["'”’)\]]*\s+/);
    return parts[parts.length - 1] || '';
}
/** The sentence that starts where `tail` starts, brackets blanked. */
function firstSentence(tail) {
    const m = /^[\s\S]*?(?:[.!?…]|$)/.exec(blankBrackets(tail));
    return m ? m[0] : '';
}

/**
 * Speaker on one side of a quotation. words are in reading order; nearEnd means the
 * quotation follows them. Only the eight words beside the quotation count.
 */
function speakerBeside(words, nearEnd) {
    const n = words.length;
    if (!n) return null;
    const inWindow = i => nearEnd ? (n - 1 - i) < 8 : i < 8;
    const distOf = i => nearEnd ? (n - i) : (i + 1);
    let verbAt = -1;
    if (nearEnd) {
        for (let i = n - 1; i >= 0 && inWindow(i); i--) {
            if (SPEECH_VERB.test(words[i])) { verbAt = i; break; }
        }
    } else {
        for (let i = 0; i < n && inWindow(i); i++) {
            if (SPEECH_VERB.test(words[i])) { verbAt = i; break; }
        }
    }
    if (verbAt >= 0) {
        // The subject stands before the verb. The name after it was spoken to.
        for (let i = verbAt - 1; i >= 0 && inWindow(i); i--) {
            if (isPronoun(words[i])) return { who: words[i], dist: distOf(verbAt), verb: true };
            if (/^voices?$/i.test(words[i]) && i > 0 && isPossessive(words[i - 1])) {
                return { who: nameSpan(words, i - 1).replace(/[’']s$/i, '').replace(/s[’']$/i, 's'), dist: distOf(verbAt), verb: true };
            }
            if (RELATION_NOUN.test(words[i])) {
                let p = i - 1;
                if (p > 0 && !isPossessive(words[p]) && !looksLikeName(words[p]) && !/^(his|her|their|my|your|our|the)$/i.test(words[p])) p--;
                if (p >= 0 && (isPossessive(words[p]) || looksLikeName(words[p]))) {
                    return { who: nameSpan(words, p) + ' ' + words[i], dist: distOf(verbAt), verb: true };
                }
                if (p >= 0 && /^(his|her|their|my|your|our|the)$/i.test(words[p])) {
                    return { who: words[p] + ' ' + words[i], dist: distOf(verbAt), verb: true };
                }
                return { who: words[i], dist: distOf(verbAt), verb: true };
            }
            if (looksLikeName(words[i])) {
                if (isPossessive(words[i])) {
                    if (i + 1 < verbAt) {
                        if (/^voices?$/i.test(words[i + 1])) {
                            return { who: nameSpan(words, i).replace(/[’']s$/i, '').replace(/s[’']$/i, 's'), dist: distOf(verbAt), verb: true };
                        }
                        return { who: nameSpan(words, i) + ' ' + words[i + 1], dist: distOf(verbAt), verb: true };
                    }
                    continue;
                }
                return { who: nameSpan(words, i), dist: distOf(verbAt), verb: true };
            }
        }
        for (let i = verbAt + 1; i < n && inWindow(i); i++) {
            // "the banker said, directing his words at Jessica": a name after a preposition is
            // whom it was aimed at, not who spoke.
            if (i > 0 && OBJECT_MARK.test(words[i - 1])) continue;
            if (isPronoun(words[i])) return { who: words[i], dist: distOf(verbAt), verb: true };
            if (looksLikeName(words[i])) {
                if (isPossessive(words[i])) {
                    if (i + 1 < n) {
                        if (/^voices?$/i.test(words[i + 1])) {
                            return { who: nameSpan(words, i).replace(/[’']s$/i, '').replace(/s[’']$/i, 's'), dist: distOf(verbAt), verb: true };
                        }
                        if (RELATION_NOUN.test(words[i + 1])) {
                            return { who: nameSpan(words, i) + ' ' + words[i + 1], dist: distOf(verbAt), verb: true };
                        }
                    }
                    continue;
                }
                return { who: nameSpan(words, i), dist: distOf(verbAt), verb: true };
            }
        }
        return null;
    }
    for (let i = nearEnd ? n - 1 : 0; inWindow(i) && i >= 0 && i < n; i += nearEnd ? -1 : 1) {
        if (!looksLikeName(words[i])) continue;
        if (isPossessive(words[i])) {
            if (i + 1 < n && /^voices?$/i.test(words[i + 1])) {
                return { who: nameSpan(words, i).replace(/[’']s$/i, '').replace(/s[’']$/i, 's'), dist: distOf(i), verb: false };
            }
            if (i + 1 < n && RELATION_NOUN.test(words[i + 1])) {
                return { who: nameSpan(words, i) + ' ' + words[i + 1], dist: distOf(i), verb: false };
            }
            continue;
        }
        return { who: nameSpan(words, i), dist: distOf(i), verb: false };
    }
    return null;
}

function speakerKey(who) {
    if (!who || /^(he|she|it|they|i)$/i.test(who)) return '';
    if (isRelationPhrase(who)) return '';
    return who.replace(/^the\s+/i, '').trim().replace(/[’']s$/, '').replace(/\s+/g, ' ').toLowerCase();
}

/**
 * The key a name has in `keys` (the cast, or the speakers found so far): the whole name; else
 * its last word, as casts saved before whole names were keyed by it; else the one key that ends
 * in that word ("loesp" is "tyl loesp"). Two characters with that word, as Mr and Mrs Bennet,
 * and a bare "Bennet" matches neither. With no match, the name's own key.
 */
function castKey(key, keys) {
    if (!key || !keys) return key;
    const has = k => (keys instanceof Set ? keys.has(k) : Object.prototype.hasOwnProperty.call(keys, k));
    if (has(key)) return key;
    if (_narrCastAliases) {
        const norm = key.replace(/’/g, "'").replace(/\./g, '').replace(/\s+/g, ' ').trim();
        const mapped = _narrCastAliases[key] || _narrCastAliases[norm] || _narrCastAliases[norm.replace(/'/g, '')];
        if (mapped && has(mapped)) return mapped;
    }
    const last = key.split(' ').pop();
    if (last !== key && has(last)) return last;
    const all = keys instanceof Set ? [...keys] : Object.keys(keys);
    const ends = all.filter(k => k === last || k.endsWith(' ' + last));
    return ends.length === 1 ? ends[0] : key;
}


function zoneBefore(text, index) {
    const before = text.slice(0, index);
    const parts = blankBrackets(before).split(/[.!?…]["'”’)\]]*\s/);
    const last = parts[parts.length - 1] || '';
    return { at: before.length - last.length, text: before.slice(before.length - last.length) };
}





/** The quotations in a paragraph, each with the name within eight words of it, if any. */
function narrationQuotes(text) {
    const out = [];
    const re = quoteRegex(text);
    // Found with brackets blanked: quote marks inside one ([[say "hush" softly]]) are part of
    // the instruction, not a quotation. The words come from the text, brackets and all.
    const plain = blankBrackets(text);
    let m;
    while ((m = re.exec(plain))) {
        // Before the quote, only its own sentence: '"Late," Tom said. "I know," Anna replied.' is
        // Anna's -- the previous sentence's "Tom said" used to win, being nearer than "Anna replied".
        // Only the narration counts: a name inside a quotation is someone spoken to or about.
        // '"Really, Mr. Collins," cried Elizabeth, "you puzzle me."' gave its second half to Collins.
        const bare = plain.replace(quoteRegex(plain), all => ' '.repeat(all.length));
        const lead = zoneBefore(bare, m.index);
        const before = quoteWords(bare.slice(lead.at, m.index));
        const after = quoteWords(bare.slice(m.index + m[0].length));
        let left = speakerBeside(before, true);
        let right = speakerBeside(after, false);
        // No speech verb: the action beat beside the quotation speaks, and its subject is the
        // speaker -- 'Tom turned to Anna. "We have to go."' is Tom, not the nearer Anna. A beat
        // whose names are all objects names nobody, and the narrator keeps the line.
        const beatBefore = lastSentence(bare.slice(0, m.index));
        const beatAfter = firstSentence(bare.slice(m.index + m[0].length));
        if (left && !left.verb) {
            const s = sentenceSubject(beatBefore);
            left = s ? { who: s, dist: left.dist, verb: false } : null;
        } else if (!left && !/[A-Za-z]/.test(bare.slice(lead.at, m.index))) {
            // A quote that opens its sentence: the sentence before is its action beat.
            const s = sentenceSubject(beatBefore);
            if (s) left = { who: s, dist: 1, verb: false };
        }
        if (right && !right.verb) {
            const s = sentenceSubject(beatAfter);
            right = s ? { who: s, dist: right.dist, verb: false } : null;
        }
        // A speech verb beats a bare name. Two verbs: the closer one. Otherwise the nearer name.
        let pick = null;
        if (left && right) {
            if (left.verb !== right.verb) pick = left.verb ? left : right;
            else pick = left.dist <= right.dist ? left : right;
        } else pick = left || right;
        const who = pick ? pick.who : null;
        const inner = text.slice(m.index + 1, m.index + m[0].length - 1);
        let key = castKey(speakerKey(who), _narrCast);
        let tag = quoteCueTag(text, m.index, m[0].length);
        // Smart Cast's script by the quote's words alone yields to a speaking word in the text:
        // '"What?" said Paul.' stays Paul's, whoever Gemini heard say "What?" elsewhere.
        if (!(key && pick && pick.verb) && _narrCastScript && Object.keys(_narrCastScript).length) {
            const norm = inner.trim().toLowerCase();
            const nKey = normQuoteKey(inner);
            const matchedKey = _narrCastScript[norm] || _narrCastScript[nKey];
            if (matchedKey && _narrCast && _narrCast[matchedKey]) {
                key = matchedKey;
                const matchedCue = _narrCastCues && (_narrCastCues[norm] || _narrCastCues[nKey]);
                if (matchedCue && !tag) tag = matchedCue;
            }
        }
        const q = {
            start: m.index, end: m.index + m[0].length, inner: inner, who: who,
            tag: tag,
            key: key,
            context: [beatBefore, beatAfter]
        };
        out.push(q);
    }
    return out;
}

function normQuoteKey(s) {
    return String(s || '').trim().toLowerCase()
        .replace(/[\u2018\u2019]/g, "'")
        .replace(/[\u201C\u201D]/g, '"')
        .replace(/[\u2014\u2013]|--/g, '-')
        .replace(/\u2026/g, '...')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Speakers for a run of paragraph texts: an array (one per text) of its quotations with `key`
 * resolved as far as the rules allow. `known` is the set of speaker keys named explicitly
 * anywhere in the book as loaded, which is what a pronoun may resolve to.
 */
/**
 * True when `key` stands beside the quotation as someone other than its sentence's subject:
 * '"Go," she told Tom.' or 'She glared at Tom. "Get out."' -- Tom is spoken to, so "she" is
 * not Tom. 'Anna stood up. "Go," she said.' leaves Anna the subject, and "she" is Anna.
 */
function doneTo(q, key, known) {
    return (q.context || []).some(s => {
        const named = quoteWords(s).filter(looksLikeName).map(w => castKey(speakerKey(w), known));
        if (named.indexOf(key) < 0) return false;
        const subject = sentenceSubject(s);
        return !subject || castKey(speakerKey(subject), known) !== key;
    });
}

/** A paragraph's block index (data-model-index), the key Smart Cast's script uses; -1 if none. */
function scriptBlockIndex(el) {
    const idx = el && el.getAttribute ? parseInt(el.getAttribute('data-model-index'), 10) : NaN;
    return isFinite(idx) ? idx : -1;
}

/** `at`, when given, is each text's block index, for Smart Cast's per-paragraph script. */
function attributeParagraphs(texts, known, at) {
    const result = [];
    // There is no back-and-forth guess: a line with nothing naming its speaker is the
    // narrator's. "Whoever spoke two lines before" was wrong once in three in Pride and
    // Prejudice, where a third person answers untagged -- Darcy's "Certainly not." read as
    // Bingley (removed in 0.16.39; Ed: correct over voiced).
    let lastAddressed = null;                   // character vocatively addressed in question just before
    let lastQuestionSpeaker = null;             // speaker of that question
    for (let textIdx = 0; textIdx < texts.length; textIdx++) {
        const text = texts[textIdx];
        const qs = narrationQuotes(text);
        if (!qs.length) {
            result.push(qs);
            // Backward voice attribution: e.g. "The voice was Duke Leto's."
            const voiceMatch = /^\s*the\s+voice\s+(?:was|belonged\s+to)\s+([A-Z][\w’'-]+(?:\s+[A-Z][\w’'-]+)?)[’']s/i.exec(text);
            if (voiceMatch) {
                const vk = castKey(speakerKey(voiceMatch[1]), known);
                if (vk && known.has(vk)) {
                    if (result.length > 1 && result[result.length - 2].length > 0) {
                        const prevQs = result[result.length - 2];
                        for (const pq of prevQs) {
                            if (!pq.key) pq.key = vk;
                        }
                    }
                    continue;
                }
            }
            // A long description, or narration naming two or more characters, ends a question's
            // claim on the answer (rule 1 below): who answers after it is a guess.
            const beat = blankBrackets(text);
            const beatSpans = (beat.match(/[A-Z][\w’'-]+/g) || []).concat(beat.match(/[A-Z][\w’'-]+(?:\s+[A-Z][\w’'-]+)+/g) || []);
            const beatNamed = new Set(beatSpans.map(w => castKey(speakerKey(w), known)).filter(k => known.has(k)));
            if (text.length > 350 || beatNamed.size >= 2) {
                lastAddressed = null;
                lastQuestionSpeaker = null;
            }
            continue;
        }

        // Smart Cast's script for this very paragraph ('@<block>:<quote>') overrides the rules:
        // Gemini read the quote in place. (The words-only entries were applied in narrationQuotes.)
        const block = at && at[textIdx] >= 0 ? at[textIdx] : -1;
        if (block >= 0 && _narrCastScript && Object.keys(_narrCastScript).length) {
            for (const q of qs) {
                const rawNorm = (q.inner || '').trim().toLowerCase();
                const nKey = normQuoteKey(q.inner);
                const k = '@' + block + ':' + rawNorm;
                const kNorm = '@' + block + ':' + nKey;
                const matched = _narrCastScript[k] || _narrCastScript[kNorm];
                if (matched && _narrCast && _narrCast[matched]) {
                    q.key = matched;
                    const cue = _narrCastCues ? (_narrCastCues[k] || _narrCastCues[kNorm]) : '';
                    if (cue && !q.tag) q.tag = cue;
                }
            }
        }
        const outside = blankBrackets(text).replace(quoteRegex(text), ' ');
        const candSpans = (outside.match(/[A-Z][\w’'-]+/g) || []).concat(outside.match(/[A-Z][\w’'-]+(?:\s+[A-Z][\w’'-]+)+/g) || []);
        const named = new Set(candSpans.map(w => castKey(speakerKey(w), known)).filter(k => known.has(k)));
        const explicit = new Set(qs.filter(q => q.key).map(q => q.key));
        const isAnswering = /\b(answered|replied|responded|retorted|countered|conceded)\b/i.test(outside) ||
            qs.some(q => /\b(answered|replied|responded|retorted|countered|conceded)\b/i.test(q.tag || ''));

        for (const q of qs) {
            if (q.key) continue;

            // 1. If answering a question that addressed a known character:
            if (isAnswering && lastAddressed && known.has(lastAddressed) && lastAddressed !== lastQuestionSpeaker) {
                const possessorMatch = q.who && q.who.match(/^([A-Z][A-Za-z'’-]*)[’']s\s+/i);
                const possessorKey = possessorMatch ? castKey(speakerKey(possessorMatch[1]), known) : null;
                if (!possessorKey || possessorKey !== lastAddressed) {
                    q.key = lastAddressed;
                    continue;
                }
            }

            // 2. Standard pronoun / single named candidate
            if (q.who && named.size === 1 && !doneTo(q, [...named][0], known)) q.key = [...named][0];   // "he said", one candidate
            else if (explicit.size === 1) q.key = [...explicit][0];           // one speaker per paragraph
        }
        const speaker = (qs.find(q => q.key) || {}).key;

        let nextAddressed = null;
        for (const q of qs) {
            if (/[?]["'”’]?\s*$/.test(q.inner) || /[?]/.test(q.inner)) {
                const endMatch = /[,\s]+([A-Z][A-Za-z'’-]+(?:\s+[A-Z][A-Za-z'’-]+)?)\s*[?]["'”’]?\s*$/.exec(q.inner);
                const startMatch = /^\s*["'“‘]?\s*([A-Z][A-Za-z'’-]+(?:\s+[A-Z][A-Za-z'’-]+)?)\s*,\s+[^?!]+[?]/i.exec(q.inner);
                const voc = (endMatch && endMatch[1]) || (startMatch && startMatch[1]);
                if (voc && !NOT_A_NAME.test(voc)) {
                    const vk = castKey(speakerKey(voc), known);
                    if (vk && known.has(vk) && vk !== speaker) {
                        nextAddressed = vk;
                        break;
                    }
                }
            }
        }
        lastAddressed = nextAddressed;
        lastQuestionSpeaker = speaker;

        result.push(qs);
    }
    return result;
}

/** Speaker keys named outright (not by pronoun) in these texts. */
function knownSpeakers(texts) {
    const known = new Set();
    for (const t of texts) {
        if (!/[“"‘]/.test(t)) continue;
        for (const q of narrationQuotes(t)) if (q.key) known.add(q.key);
    }
    return known;
}

/**
 * Paragraph texts Find characters reads. A markdown or text file keeps the whole book
 * in DocumentModel; the preview only mounts a window of it, so a scan of the blocks on
 * screen missed anyone further on. An epub's model is not that window's plain text, so
 * the scan stays on the chapter that is loaded.
 */
function castScanTexts() {
    if (DocumentModel.kind !== 'epub'
        && Array.isArray(DocumentModel.blocks) && DocumentModel.blocks.length) {
        return {
            whole: true,
            texts: DocumentModel.blocks.map(b => oneNotation(String(b && b.raw || '').trim())),
            at: DocumentModel.blocks.map((b, i) => i)
        };
    }
    const all = (typeof document !== 'undefined' && document.querySelectorAll)
        ? Array.from(document.querySelectorAll('#editor .block')) : [];
    return { whole: false, texts: all.map(el => oneNotation((el.innerText || '').trim())), at: all.map(scriptBlockIndex) };
}

/**
 * The characters with how many lines each speaks, for the cast list in Narrator Manager.
 * Sent to the host as host_narrator_cast. `whole` says whether this was the full book.
 */
window.narrationCastScan = function () {
    narrTagsFor(DocumentModel);
    const src = castScanTexts();
    const known = knownSpeakers(src.texts);
    const counts = {}, names = {};
    attributeParagraphs(src.texts, known, src.at).forEach(qs => qs.forEach(q => {
        if (!q.key) return;
        counts[q.key] = (counts[q.key] || 0) + 1;
        if (q.who && !/^(he|she|it|they|i)$/i.test(q.who)) {
            const n = names[q.key] = names[q.key] || {};
            n[q.who] = (n[q.who] || 0) + 1;
        }
    }));
    // A bare surname found alone ("Loesp") is the one character whose whole name ends in it
    // ("tyl Loesp"); with two such characters (Mr and Mrs Bennet) it stays apart.
    Object.keys(counts).filter(k => k.indexOf(' ') < 0).forEach(k => {
        const whole = Object.keys(counts).filter(w => w.endsWith(' ' + k));
        if (whole.length !== 1) return;
        counts[whole[0]] += counts[k];
        const into = names[whole[0]] = names[whole[0]] || {};
        Object.keys(names[k] || {}).forEach(n => { into[n] = (into[n] || 0) + names[k][n]; });
        delete counts[k];
        delete names[k];
    });
    const list = Object.keys(counts).filter(k => counts[k] >= 2).map(k => {
        const forms = names[k] || {};
        const name = Object.keys(forms).sort((a, b) => forms[b] - forms[a])[0] || k;
        return { key: k, name: name, lines: counts[k] };
    }).sort((a, b) => b.lines - a.lines);
    narrLog('cast scan: ' + list.length + ' characters over ' + src.texts.length + ' blocks'
        + (src.whole ? ', whole book' : ', loaded part'));
    try {
        window.chrome.webview.postMessage('host_narrator_cast:' + JSON.stringify({ whole: src.whole, characters: list }));
    } catch (e) {}
    return list;
};

/**
 * Paragraphs with dialogue, up to 200 of them, each with what a reader would need beside it to know who is
 * speaking: { blocks, paras }, the texts and which paragraph each is. `textOf(i)` for lo <= i < hi.
 */
function dialogueExcerpts(textOf, lo, hi, paraOf) {
    const blocks = [], paras = [];
    for (let i = lo; i < hi && blocks.length < 200; i++) {
        const t = textOf(i);
        if (!/[“"‘]/.test(t)) continue;
        let combined = t;
        // This quote's own paragraph has no speech tag, and the next one says whose voice it was.
        const next = i + 1 < hi ? textOf(i + 1) : '';
        if (/^\s*the\s+voice\s+(?:was|belonged\s+to)\b/i.test(next)) combined = combined + ' ' + next;
        // The paragraph before was a short entrance or action, and this one only says "he said".
        if (i > lo && /^\s*["'“‘]/.test(t) && /\b(he|she|they)\s+said\b/i.test(t)) {
            const prev = textOf(i - 1);
            if (prev && !/[“"‘]/.test(prev) && prev.length < 200 && /\b[A-Z][\w’'-]+/.test(prev)) combined = prev + ' ' + combined;
        }
        blocks.push(combined);
        paras.push(paraOf ? paraOf(i) : i);
    }
    return { blocks: blocks, paras: paras };
}

/**
 * Extracts dialogue paragraphs from the document/chapter for the Gemini Script Director.
 * Sent to the host as host_narrator_gemini_payload.
 */
window.narrationGeminiPayload = function () {
    narrTagsFor(DocumentModel);
    const src = castScanTexts();
    // `paras`: each excerpt's block index, so the host keys Gemini's answer to the paragraph it was about.
    const { blocks, paras } = dialogueExcerpts(i => (src.texts[i] || '').trim(), 0, src.texts.length, i => src.at[i]);
    if (!blocks.length) {
        for (let i = 0; i < Math.min(src.texts.length, 50); i++) {
            const t = (src.texts[i] || '').trim();
            if (t) { blocks.push(t); paras.push(src.at[i]); }
        }
    }
    let docTitle = "";
    if (DocumentModel.title) {
        docTitle = DocumentModel.title;
    } else if (typeof document !== 'undefined' && document.title && document.title !== "TypoZen Editor") {
        docTitle = document.title;
    }
    narrLog('gemini payload: ' + blocks.length + ' dialogue blocks extracted'
        + (src.whole ? ', whole book' : ', loaded part') + (docTitle ? ', title: ' + docTitle : ''));
    try {
        window.chrome.webview.postMessage('host_narrator_gemini_payload:' + JSON.stringify({
            whole: src.whole,
            title: docTitle,
            blocks: blocks,
            paras: paras
        }));
    } catch (e) {}
    return blocks;
};

function chapterBoundsAt(bi) {
    const total = Array.isArray(DocumentModel.blocks)
        ? DocumentModel.blocks.length : 0;
    try {
        if (_bookUnits && _bookUnits.length) {
            for (let i = 0; i < _bookUnits.length; i++) {
                const u = _bookUnits[i];
                if (u && bi >= u.start && bi < u.end) return { start: u.start, end: u.end, total: total || u.end };
            }
        }
    } catch (e) {}
    try {
        if (_chapterEntries && _chapterEntries.length) {
            let start = 0, end = total;
            for (let i = 0; i < _chapterEntries.length; i++) {
                const at = _chapterEntries[i].bi | 0;
                if (at <= bi) start = at;
                else { end = at; break; }
            }
            if (end > start) return { start: start, end: end, total: total || end };
        }
    } catch (e) {}
    const all = (typeof document !== 'undefined' && document.querySelectorAll)
        ? Array.from(document.querySelectorAll('#editor .block')) : [];
    if (all.length) {
        const s = scriptBlockIndex(all[0]);
        const e = scriptBlockIndex(all[all.length - 1]);
        if (s >= 0 && e >= s) return { start: s, end: e + 1, total: Math.max(total, e + 1) };
    }
    return { start: 0, end: total, total: total };
}

function hasScriptInRange(uStart, uEnd) {
    if (!_narrCastScript) return false;
    const keys = Object.keys(_narrCastScript);
    for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (k.charCodeAt(0) !== 64) continue; // '@'
        const colon = k.indexOf(':');
        if (colon <= 1) continue;
        const idx = parseInt(k.slice(1, colon), 10);
        if (idx >= uStart && idx < uEnd) return true;
    }
    return false;
}

function blockPlainAtModelIndex(bi) {
    if (Array.isArray(DocumentModel.blocks) && DocumentModel.blocks[bi]) {
        if (typeof DocumentModel.blockText === 'function') return oneNotation(String(DocumentModel.blockText(bi) || '').trim());
        return oneNotation(String(DocumentModel.blocks[bi].raw || '').trim());
    }
    if (typeof document !== 'undefined' && document.querySelector) {
        const el = lineOnPage(bi);
        if (el) return oneNotation((el.innerText || '').trim());
    }
    return '';
}

function scriptChapterRange(uStart, uEnd) {
    if (!(uEnd > uStart)) return false;
    const rangeKey = uStart + ':' + uEnd;
    if (_autoScriptedRanges[rangeKey]) return false;
    if (hasScriptInRange(uStart, uEnd)) {
        _autoScriptedRanges[rangeKey] = true;
        return false;
    }
    const { blocks, paras } = dialogueExcerpts(blockPlainAtModelIndex, uStart, uEnd);
    _autoScriptedRanges[rangeKey] = true;
    if (!blocks.length) return false;
    _bgScriptingChapter = true;
    readBarPaint();
    narrLog('auto-script: requesting background Gemini script for blocks ' + uStart + '..' + uEnd + ' (' + blocks.length + ' dialogue blocks)');
    try {
        window.chrome.webview.postMessage('host_narrator_gemini_auto:' + JSON.stringify({
            blocks: blocks,
            paras: paras
        }));
    } catch (e) {}
    return true;
}

function maybeAutoScriptChapterAt(bi, checkImminentNext) {
    // Block ranges mean nothing in another document: what was asked for in the last one, and
    // its "Scripting..." status, do not carry over.
    const doc = DocumentModel.blocks;
    if (doc !== _autoScriptedDoc) {
        _autoScriptedDoc = doc;
        _autoScriptedRanges = {};
        _bgScriptingChapter = false;
    }
    readBarPaint();
    if (!_narrAutoSmartCast || _narrPrivate || !_narrCast || !Object.keys(_narrCast).length || !(bi >= 0)) return false;
    const bounds = chapterBoundsAt(bi);
    let triggered = scriptChapterRange(bounds.start, bounds.end);
    if (checkImminentNext && bounds.end > bounds.start && bounds.end < bounds.total) {
        const span = bounds.end - bounds.start;
        const threshold = bounds.end - Math.max(20, Math.floor(span * 0.35));
        if (bi >= threshold) {
            const nextBounds = chapterBoundsAt(bounds.end);
            if (nextBounds.end > nextBounds.start && nextBounds.start >= bounds.end) {
                if (scriptChapterRange(nextBounds.start, nextBounds.end)) triggered = true;
            }
        }
    }
    return triggered;
}
window.maybeAutoScriptChapterAt = maybeAutoScriptChapterAt;

window.narrationChapterInfo = function () {
    const src = castScanTexts();
    let minIdx = -1, maxIdx = -1, dlgBlocks = 0;
    for (let i = 0; i < src.texts.length; i++) {
        const idx = src.at[i];
        if (idx >= 0) {
            if (minIdx < 0 || idx < minIdx) minIdx = idx;
            if (idx + 1 > maxIdx) maxIdx = idx + 1;
        }
        const t = (src.texts[i] || '').trim();
        if (/[“"‘]/.test(t)) dlgBlocks++;
    }
    const info = { start: minIdx >= 0 ? minIdx : 0, end: maxIdx > 0 ? maxIdx : src.texts.length, dialogueBlocks: dlgBlocks, whole: !!src.whole };
    try {
        window.chrome.webview.postMessage('host_narrator_chapter_info:' + JSON.stringify(info));
    } catch (e) {}
    return info;
};

/** A cast line's own direction: the speech tag's words, else its punctuation. */
function quoteDirection(q) {
    const phrase = cuePhrase(q.tag || '', q.who);
    if (phrase) return phrase;
    if (/!/.test(q.inner)) return 'emphatic';
    if (/(—|–|\.\.\.|…)\s*$/.test(q.inner)) return 'breaking off';
    return '';
}

/**
 * A paragraph cut between voices: each line of a cast character in their voice, and the
 * narration around them -- including lines by characters with no voice of their own -- in
 * the narrator's.
 */
function castSay(key) {
    const s = _narrCastSay && _narrCastSay[key];
    return typeof s === 'string' ? s.trim() : '';
}


