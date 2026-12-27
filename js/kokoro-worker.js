// A simple polyfill for window if the library expects it
self.window = self;

// The engine is written for websites: it saves every file it fetches in the browser's cache
// ("transformers-cache" for the model, "kokoro-voices" for the voices). Here the files are
// already on this disk, so that was a second copy of the model, 310 MB of it (2026-12-20).
// It gets a cache that keeps nothing. Not env.useBrowserCache: kokoro-js 1.2.1 exports an
// env with wasmPaths only, so setting that does nothing, and the voices ignore it anyway.
Object.defineProperty(self, 'caches', {
    configurable: true,
    value: {
        open: async () => ({ match: async () => undefined, put: async () => {} })
    }
});

// Three mistakes in the shaders the engine (ONNX Runtime Web) writes, put right on the way to the card.
//
// 1. Whispering, with the full-precision model. Kokoro's pitch comes from a sine whose input grows
//    all through a passage. Some graphics chips (measured: Intel Iris Xe, 2026-12-24) return
//    nonsense for sin and cos past 131,072, so the voice lost its pitch partway. Taking whole turns
//    off first gives the same answer from a small input. 2 pi is in two parts so that nothing is
//    rounded away. Only for 32-bit numbers: 16-bit ones are right, and this would break them.
//
// 2. Noise, then silence, with the Standard (16-bit) model. ConvTranspose works out positions in
//    the model's own number type, and a 16-bit number cannot count past 2,048 without skipping.
//    Speech is thousands of steps long. Positions are worked out in 32 bits instead.
//
// 3. A blank passage, now and then, with the Standard model. The angle of a sound is atan(y / x),
//    and where both are 0 that is not a number, which spreads to the whole passage. An angle of 0
//    is right there. Tested on the bits: a compiler may drop a comparison of a number with itself.
function mendShader(code) {
    if (/dyCorner/.test(code)) return code.replace(/\bf16\((dyRCorner|dyCCorner|wR|wC|uniforms\.[^()]*)\)/g, 'f32($1)');
    const type = (code.match(/inputData\s*:\s*array<vec4<(f16|f32)>>/) || [])[1];
    if (type && /=\s*atan\(a\)/.test(code)) {
        return code.replace(/=\s*atan\(a\)/g, '=select(atan(a), vec4<' + type + '>(0.0), ' +
            '(bitcast<vec4<u32>>(vec4<f32>(a)) & vec4<u32>(0x7fffffffu)) > vec4<u32>(0x7f800000u))');
    }
    if (/=\s*(?:sin|cos)\(a\)/.test(code) && type === 'f32') {
        const turns = 'floor(a / 6.283185307179586 + 0.5)';
        return code.replace(/(=\s*(?:sin|cos))\(a\)/g,
            (m, fn) => fn + '((a - 6.28125 * ' + turns + ') - 0.0019353071795864769 * ' + turns + ')');
    }
    return code;
}
if (self.GPUDevice) {
    const create = GPUDevice.prototype.createShaderModule;
    GPUDevice.prototype.createShaderModule = function(d) {
        const code = mendShader(d.code);
        return create.call(this, code === d.code ? d : Object.assign({}, d, { code: code }));
    };
}

// False for silence, or for sound that is not numbers: a card that gets the sums wrong gives either.
function hasSound(samples) {
    let peak = 0;
    for (let i = 0; i < samples.length; i++) {
        const v = Math.abs(samples[i]);
        if (!(v < Infinity)) return false;
        if (v > peak) peak = v;
    }
    return peak > 0.001;
}

let _kokoroEngine = null;

self.onmessage = async function(e) {
    const data = e.data;
    
    if (data.type === 'init') {
        try {
            const ext = data.ext;
            
            // Import the engine module
            const module = await import(ext.base + 'engine.js');
            const KokoroTTS = module.KokoroTTS || module.default?.KokoroTTS || self.KokoroTTS;
            
            // Set ONNX WASM path
            if (module.env) {
                try { module.env.wasmPaths = ext.base; }
                catch (err) { self.postMessage({ type: 'fault', error: 'wasmPaths: ' + (err.message || err) }); }     // it may still start
            }
            
            _kokoroEngine = await KokoroTTS.from_pretrained(ext.model, {
                dtype: ext.dtype,
                device: "webgpu"
            });
            
            self.postMessage({ type: 'init_done' });
        } catch (err) {
            self.postMessage({ type: 'init_error', error: err.message || err.toString() });
        }
    } else if (data.type === 'generate') {
        if (!_kokoroEngine) {
            self.postMessage({ type: 'generate_error', id: data.id, error: "Kokoro engine not initialized in worker." });
            return;
        }
        
        try {
            const audio = await _kokoroEngine.generate(data.text, { voice: data.voice, speed: data.speed });
            if (audio && audio.audio) {
                if (!hasSound(audio.audio)) throw new Error("the voice came out blank on this graphics card");
                // Transfer the Float32Array buffer back to the main thread for performance
                self.postMessage({ 
                    type: 'generate_done', 
                    id: data.id, 
                    audio: audio.audio, 
                    sampling_rate: audio.sampling_rate 
                }, [audio.audio.buffer]);
            } else {
                throw new Error("Invalid audio response from engine.");
            }
        } catch (err) {
            self.postMessage({ type: 'generate_error', id: data.id, error: err.message || err.toString() });
        }
    }
};
