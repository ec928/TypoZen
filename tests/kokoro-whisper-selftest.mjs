/**
 * Kokoro must not whisper the later part of a paragraph (Ed, 2026-12-24). An Intel graphics chip
 * gets sin() wrong past 131,072, and js/kokoro-worker.js rewrites the engine's shader to keep its
 * input small. This runs the real worker file against a stand-in GPUDevice, with the shaders
 * kokoro-js 1.2.1 sends, and works the rewritten sum out in 32-bit arithmetic. Hearing it needs a
 * graphics card and the installed voices; it was compared with the processor's audio by hand.
 *
 * The Standard (16-bit) model made noise and then nothing: positions counted in 16 bits, and the
 * angle of 0 / 0 (Ed, 2026-12-24). Both are mended the same way. Sound that is blank is an error,
 * never played as silence. And it must read a very long sentence to its end.
 */
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { fileURLToPath } from 'url';

const js = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'js');
const file = process.env.KOKORO_WORKER || path.join(js, 'kokoro-worker.js');
let passed = 0, failed = 0;
const assert = (ok, msg) => { if (ok) { passed++; console.log('  OK   ' + msg); } else { failed++; console.error('  FAIL ' + msg); } };

class GPUDevice { createShaderModule(d) { return d; } }
const self = { GPUDevice };
vm.runInNewContext(fs.readFileSync(file, 'utf8'), { self, GPUDevice, Object, URL });
const send = (d) => new GPUDevice().createShaderModule(d);
const shader = (fn, type) => `@group(0) @binding(0) var<storage, read> inputData: array<vec4<${type}>>;
@group(0) @binding(1) var<storage, read_write> outputData: array<vec4<${type}>>;
fn main() { let a = inputData[global_idx];
    outputData[global_idx]=${fn}(a);
}`;

const F = Math.fround;
for (const fn of ['sin', 'cos']) {
    const sent = send({ label: fn, code: shader(fn, 'f32') });
    const sum = (sent.code.match(new RegExp('=' + fn + '\\((.*)\\);')) || [])[1] || 'a';
    // The same sum, every step rounded to 32 bits as the chip does.
    const turns = (a) => Math.floor(F(F(a / F(6.283185307179586)) + 0.5));
    const small = (a) => F(F(a - F(6.28125 * turns(a))) - F(F(0.0019353071795864769) * turns(a)));
    assert(sum === '(a - 6.28125 * floor(a / 6.283185307179586 + 0.5)) - 0.0019353071795864769 * floor(a / 6.283185307179586 + 0.5)',
        fn + ' takes whole turns off its input first');
    let worst = 0, big = 0;
    for (let i = 0; i < 40000; i++) {
        const a = F(i * 9.7), r = small(a);
        big = Math.max(big, Math.abs(r));
        worst = Math.max(worst, Math.abs(Math[fn](r) - Math[fn](a)));
    }
    assert(big < 3.3 && worst < 0.001, fn + ' up to 388,000: input at most ' + big.toFixed(2) + ', worst error ' + worst.toExponential(1));
    assert(sent.label === fn, 'the rest of the request is passed on');
    const half = shader(fn, 'f16');
    assert(send({ code: half }).code === half, 'the 16-bit ' + fn + ' is left alone');
}
// Positions along the sound, from the engine's ConvTranspose shader. 16-bit numbers skip past 2,048.
const conv = `let dyCorner = vec2<i32>(i32(r), i32(c)) - uniforms.pads;
var dotProd = f16(0.0);
let dyR = (f16(dyRCorner) + f16(wR)) / f16(uniforms.strides[0]);
if (dyR < 0.0 || dyR >= f16(uniforms.Dy_shape[2]) || fract(dyR) > 0.0) { continue; }
let dyC = (f16(dyCCorner) + f16(wC)) / f16(uniforms.strides.y);
if (dyC < 0.0 || dyC >= f16(uniforms.Dy_shape[3]) || fract(dyC) > 0.0) { continue; }`;
const mended = send({ code: conv }).code;
assert(mended === conv.replace(/f16\((?!0\.0)/g, 'f32('), 'every position is worked out in 32 bits, and the sound itself is left in 16');
const conv32 = conv.replace(/f16/g, 'f32');
assert(send({ code: conv32 }).code === conv32, 'the full-precision one is already right and is left alone');
for (const type of ['f16', 'f32']) {
    const at = send({ code: shader('atan', type) }).code;
    assert(at.includes('=select(atan(a), vec4<' + type + '>(0.0), (bitcast<vec4<u32>>(vec4<f32>(a)) & vec4<u32>(0x7fffffffu)) > vec4<u32>(0x7f800000u));'),
        type + ' atan of 0 / 0 is 0');
}

// Blank sound is reported, not played.
const answer = async (samples) => {
    const said = [];
    const s = { GPUDevice, postMessage: (m) => said.push(m) };
    const ctx = vm.createContext({ self: s, GPUDevice, Object, URL, made: { generate: async () => ({ audio: samples, sampling_rate: 24000 }) } });
    vm.runInContext(fs.readFileSync(file, 'utf8') + ';_kokoroEngine = made;', ctx);
    await s.onmessage({ data: { type: 'generate', id: 1, text: 'Hello there', voice: 'af_heart', speed: 1 } });
    return said[0].type;
};
const tone = Float32Array.from({ length: 24000 }, (_, i) => 0.2 * Math.sin(i / 20));
assert(await answer(tone) === 'generate_done', 'a voice is passed on');
assert(await answer(new Float32Array(24000)) === 'generate_error', 'silence is an error');
assert(await answer(tone.map((v, i) => i > 9000 ? NaN : v)) === 'generate_error', 'and so is sound that is not numbers');

const other = shader('exp', 'f32');
assert(send({ code: other }).code === other, 'and so is every other shader');

// A sentence too long for one go is cut into pieces, or Kokoro drops its end.
const speech = fs.readFileSync(path.join(js, 'modules', '09-speech.js'), 'utf8').replace(/\r\n/g, '\n');
const take = (name) => (speech.match(new RegExp('^function ' + name + '\\([\\s\\S]*?\\n}\\n', 'm')) || [''])[0];
const groupsOf = vm.runInNewContext(take('splitLongSentence') + take('buildSentenceGroups') + ';buildSentenceGroups', { window: {} });
const words = (x) => x.split(/\s+/).join(' ').trim();
const long = 'It was the custom of the house, and had been for as long as anyone could remember, that ' +
    'nobody spoke of the matter before dinner; and since dinner was often late, and the company tired, ' +
    'it was as a rule not spoken of at all, which suited the old man, who had his reasons, and suited ' +
    'the rest of them no less, though each believed the others would have liked to hear the whole story ' +
    'from the beginning, and not one of them had ever said so.';
for (const [what, text] of [['with pauses', long], ['without any', 'and then the river '.repeat(40).trim() + '.'],
    ['two short ones', 'It rained. We stayed in.'], ['one endless word', 'a'.repeat(700)]]) {
    const g = Array.from(groupsOf(text));
    const kept = what === 'one endless word' ? g.join('') === text : words(g.join(' ')) === words(text);
    assert(g.length > 0 && g.every(x => x.length <= 250) && kept, 'a sentence ' + what + ': ' + g.map(x => x.length).join(' + ') + ' characters, nothing lost');
}
assert(/dinner;$/.test(Array.from(groupsOf(long))[0]), 'cut where the reader would pause');

// The first sound comes when the first piece is made, so a reading starts with a short one, and
// each piece is made while the one before is heard: about half as long as it takes to say.
const para = 'Privacy-first and completely free. There are no accounts, no telemetry, and no data collection. Just open it up and dive straight into your document.';
for (const [what, text] of [['a paragraph', para], ['a long sentence', long], ['a tiny first sentence', 'Yes. ' + para + ' ' + long]]) {
    const g = Array.from(groupsOf(text, true));
    assert(g[0].length <= 95 && g[0].length >= 25 && words(g.join(' ')) === words(text) && g.every(x => x.length <= 290),
        'a reading starts short, ' + what + ': ' + g.map(x => x.length).join(' + ') + ' characters, nothing lost');
    assert(g.every((x, i) => !i || x.length <= 1.9 * g.slice(0, i).reduce((n, y) => n + y.length, 0) + 60), '  and no piece outgrows what is heard while it is made');
    assert(g.every(x => /[.,;:!?\u2014\u2013]$/.test(x)), '  cut only where a reader would pause');
}
const flat = 'and then the river '.repeat(8).trim() + '.';
assert(Array.from(groupsOf(flat, true)).length === 1, 'a sentence with no pause in it is not cut');

// A paragraph reached before it was ready is not made twice.
const madeBy = (engine) => vm.runInNewContext('let _kokoroMade = new Map();' + take('makeKokoro') + ';makeKokoro', { window: { _tzReadSpeed: 1 }, _kokoroEngine: engine });
let asked = 0;
const make = madeBy({ generate: async () => { asked++; return {}; } });
await Promise.all([make('One.', 'af_heart'), make('One.', 'af_heart')]);
assert(asked === 1, 'the same piece, asked for twice, is made once');
await make('One.', 'am_adam');
assert(asked === 2, 'and again for another voice');
const fails = madeBy({ generate: async () => { asked++; throw new Error('no'); } });
await fails('Two.', 'af_heart').catch(() => {}); await fails('Two.', 'af_heart').catch(() => {});
assert(asked === 4, 'a failure is not kept');

console.log(`\npassed=${passed} failed=${failed}`);
console.log(failed ? 'KOKORO WHISPER FAILED' : 'KOKORO WHISPER PASSED');
process.exit(failed ? 1 : 0);
