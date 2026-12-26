/**
 * Choosing a voice in the real app, from its real menus, and what that does to a reading.
 *
 * One routine chooses (ChooseVoice, TypoZen_Voices.cs). Before it there were ten: a voice picked
 * from the menu during a reading said its sample over the paragraph, and the sample's end was taken
 * for the paragraph's. Each play is a line in debug.log ("tts play #4: 212 chars, voice ..."),
 * so what was spoken is read from there. Speaks a few seconds in all.
 *
 *   RUN_APP_E2E=1 node tests/voice-choice-app.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { launchApp, profileFile, profileDir, sleep } from './app-harness.mjs';
import { settledApp } from './settle.mjs';

if (process.env.RUN_APP_E2E !== '1') { console.log('skip: RUN_APP_E2E=1 to run'); process.exit(0); }
const hardStop = setTimeout(() => { console.error('over the 80 s budget'); process.exit(2); }, 80000);
const here = path.dirname(fileURLToPath(import.meta.url));
let passed = 0, failed = 0;
function ok(cond, msg, seen) {
    if (cond) { passed++; console.log('  OK   ' + msg); }
    else { failed++; console.error('  FAIL ' + msg + (seen === undefined ? '' : '  ' + JSON.stringify(seen))); }
}
async function until(fn, ms) {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) { try { const v = await fn(); if (v) return v; } catch (e) { } }
    return null;
}

let app, page;
async function menu(arg) {
    await page.evaluate(() => { window.__tzMenu = undefined; });
    await page.evaluate((a) => postMsg('debug_menu:' + a), arg);
    const r = await until(() => page.evaluate(() => window.__tzMenu), 4000) || { rows: [] };
    if (r.failed) ok(false, arg + ' threw: ' + r.failed);
    return r;
}
const LOG = path.join(profileDir, 'debug.log');
const plays = () => [...fs.readFileSync(LOG, 'utf8').matchAll(/tts play #\d+: (\d+) chars, voice (.*)/g)].map(m => ({ chars: +m[1], voice: m[2].trim() }));
const next = async (from, ms) => { await until(() => plays().length > from, ms || 5000); return plays().slice(from); };
const reading = () => page.evaluate(() => ({ on: isPlaying, paused: _ttsPaused, text: _ttsCurrent && _ttsCurrent.text, bar: readBarLive() }));

try {
    const doc = profileFile('voices.md');
    fs.copyFileSync(path.join(here, 'large-scroll-mixed.md'), doc);
    app = await launchApp({ file: doc, view: { mode: 'preview', scroll: 'pagination', columns: 2 } });
    page = app.page;
    await settledApp(app, 8000);

    const voices = async () => (await menu('bar_browse:File>Read Aloud>Windows Installed Voices')).rows.filter(r => r.enabled);
    const names = (await voices()).map(r => r.name);
    ok(names.length > 1, 'Windows has voices to choose between', names);
    const [a, b] = [names[0], names[1]];

    console.log('\n=== nothing being read ===');
    let from = plays().length;
    let r = await menu('bar_press:' + b);
    let said = await next(from);
    ok(r.clicked === 'yes' && said.length === 1 && said[0].chars === ('Hi, I am ' + b).length, 'a voice picked says a few words', [r.clicked, said, b]);
    ok((await voices()).filter(v => v.checked).map(v => v.name).join() === b, 'it alone is ticked');
    r = await menu('bar_state');
    ok(r.voice.includes(b.replace('Microsoft ', '')), 'and the status bar names it', r.voice);
    ok(await page.evaluate(() => _kokoroVoice) === 'windows_voice', 'and the page reads with it');
    const voiceB = said.length && said[0].voice;

    console.log('\n=== while reading ===');
    from = plays().length;
    await menu('click:mReadAloud');
    said = await next(from);
    const before = await reading();
    ok(before.on && before.bar && said.length === 1 && said[0].voice === voiceB && said[0].chars === before.text.length, 'Start Reading reads in that voice', [before, said]);
    from = plays().length;
    await menu('bar_press:' + a);
    said = await next(from);
    await sleep(400);
    said = plays().slice(from);
    const after = await reading();
    ok(said.length === 1 && said[0].voice !== voiceB && said[0].chars === before.text.length, 'another voice picked: the paragraph again in it, and no sample', said);
    ok(after.on && after.text === before.text, 'still on the same paragraph', [before.text, after.text]);

    console.log('\n=== the Voice Sampler ===');
    from = plays().length;
    await page.evaluate(() => postMsg('debug_menu:click:mConfigureSpeed'));
    const held = await until(async () => { const s = await reading(); return s.paused && plays().length > from ? s : null; }, 6000);
    ok(!!held, 'the reading waits while a sample plays', [await reading(), plays().slice(from)]);
    from = plays().length;
    await menu('prompt_press:Cancel');
    said = await next(from);
    const on = await reading();
    ok(said.length === 1 && said[0].chars === before.text.length && on.on && !on.paused && on.text === before.text, 'and goes on from the start of its paragraph', [said, on]);

    console.log('\n=== another page comes on screen ===');
    await page.evaluate((f) => postMsg('open_file_path:' + f), path.join(here, 'pdf-sample.pdf'));
    const off = await until(async () => { const s = await reading(); return !s.on && !s.bar ? s : null; }, 10000);
    ok(!!off, 'a PDF opened: the document\'s reading stops', await reading());
    from = plays().length;
    await sleep(1500);
    ok(plays().length === from, 'and nothing more is spoken', plays().slice(from));
    const pdf = await until(async () => { const v = await app.eval(() => window.tzPdfReadable ? _kokoroVoice : null); return v; }, 8000);
    ok(pdf === 'windows_voice', 'the PDF reads in the voice chosen in the document', pdf);
    from = plays().length;
    await app.eval(() => { speakSelection(); });
    said = await next(from);
    ok(said.length === 1, 'and reads', said);
    await app.eval(() => postMsg('host_read_bar:speed:1.4'));
    const speed = await until(() => app.eval(() => /1\.4/.test((document.querySelector('#tzReadBar .rb-speed') || {}).textContent)), 4000);
    ok(speed, 'the bar\'s speed button works on a PDF');
    await app.eval(() => { stopReading(); });
} catch (e) {
    ok(false, 'stopped: ' + (e && e.stack || e));
} finally {
    if (app) await app.close();
    clearTimeout(hardStop);
}
console.log('\npassed=' + passed + ' failed=' + failed);
console.log(failed ? 'VOICE CHOICE FAILED' : 'VOICE CHOICE PASSED');
process.exit(failed ? 1 : 0);
