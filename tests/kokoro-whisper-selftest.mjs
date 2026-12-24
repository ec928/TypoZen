/**
 * Kokoro must not whisper the later part of a paragraph (Ed, 2026-12-24). An Intel graphics chip
 * gets sin() wrong past 131,072, and js/kokoro-worker.js rewrites the engine's shader to keep its
 * input small. This runs the real worker file against a stand-in GPUDevice, with the shaders
 * kokoro-js 1.2.1 sends, and works the rewritten sum out in 32-bit arithmetic. Hearing it needs a
 * graphics card and the installed voices; it was compared with the processor's audio by hand.
 *
 * And it must read a very long sentence to its end.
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

console.log(`\npassed=${passed} failed=${failed}`);
console.log(failed ? 'KOKORO WHISPER FAILED' : 'KOKORO WHISPER PASSED');
process.exit(failed ? 1 : 0);
