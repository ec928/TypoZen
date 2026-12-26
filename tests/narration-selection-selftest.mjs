/**
 * Read Aloud on a selection follows the same rules as reading through: its lines go through the
 * paragraph path (narrationBatches), so the pieces must be the same. It used to send the selection
 * as written -- brackets read aloud, every quotation to the narrator (2026-10-10).
 *
 *   node tests/narration-selection-selftest.mjs
 */
import './shared-rules.mjs';   // the page's shared rules (tzFence*, block markers) for the extracted functions
import { readSpeechSource } from './engine-source.mjs';
const src = readSpeechSource();
const body = name => { const a = src.indexOf(name); let i = src.indexOf('{', a), d = 0;
  for (; i < src.length; i++) { if (src[i] === '{') d++; else if (src[i] === '}' && --d === 0) return src.slice(a, i + 1); } };
const slice = src.slice(src.indexOf('const NARRATION_PIECE_CAP'), src.indexOf('function narrationBatches')) + body('function narrationBatches');
const api = new Function('document', 'window', ['let DocumentModel = { kind: "markdown", blocks: [] }; let _narrCast = {}; let _narrCastSay = {}; const _narrCastAliases = {}, _narrCastScript = {}, _narrCastCues = {}, _bookUnits = [], _chapterEntries = []; const NARRATION_BATCH = 8; function narrLog() {}',
  slice, body('function partOf'),
  'return { partOf, narrationBatches, setCast: c => { _narrCast = c; }, setModel: m => { DocumentModel = m; } };'].join('\n'))(
  { querySelectorAll() { return []; } }, { chrome: { webview: { postMessage() {} } } });
const lines = ['[[say "hush" softly]] "Wait—" Anna said.', '"Wait—" Anna said [[Read it plainly. Speak softly]].', 'End test 1'];
let bad = 0;
const key = ps => JSON.stringify(ps.map(x => [x.voice || '', x.text, x.instruction || '', !!x.soft, x.direction || '']));
for (const [label, cast, model] of [['no cast', {}, 'markdown'], ['Anna voiced', { anna: 'ANNA' }, 'markdown'], ['ePub, Anna voiced', { anna: 'ANNA' }, 'epub']]) {
  api.setCast(cast); api.setModel({ kind: model, blocks: [] });
  const para = { at: 7, idx: 7, text: lines.join(' ') };
  const s = api.narrationBatches(lines.map((t, i) => Object.assign(api.partOf(para, t), { line: i })), 0, 4, false, undefined, [para]).flat();
  const p = api.narrationBatches(lines.map(t => ({ text: t })), 0, 4).flat();
  if (key(s) !== key(p)) { bad++; console.log(`FAIL ${label}: the selection differs from the paragraph path\n${key(s)}\n${key(p)}`); }
  if (s.some(x => x.at !== 7 || x.para !== para) || new Set(s.map(x => x.line)).size !== 3) { bad++; console.log(`FAIL ${label}: a piece lost its paragraph or its line`); }
}
console.log(bad ? 'NARRATION-SELECTION FAILED (' + bad + ')' : 'NARRATION-SELECTION PASSED (3)');
process.exitCode = bad ? 1 : 0;
