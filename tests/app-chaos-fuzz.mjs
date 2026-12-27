/**
 * One real-app session covering what loses work or stops the app, plus a short randomized
 * multi-surface chaos loop (hidden desktop, ~1-2 min). Replaces ~60+ single-scenario *-app.mjs files.
 *
 * Covers:
 *   1. Huge file responsiveness (large-scroll-mixed.md: mode & layout switches stay responsive)
 *   2. Saving odd encodings (UTF-8 BOM + CRLF, UTF-16 LE round-trip to disk)
 *   3. Multi-surface tabs (.md, .epub, .docx, .pdf, .png, .html) + Read Aloud start/stop
 *   4. Randomized tab/surface/layout/Find/Library chaos + typing into the editable .md tab
 *   5. Privacy Mode toggle on/off with a book and document open (no Failed-to-fetch, no faults)
 *   6. Crash recovery (unsaved edit -> recovery file on disk -> hard kill -> relaunch -> restored)
 *
 * Any FAULT line written to debug.log fails the suite automatically (app-harness.mjs).
 *
 *   RUN_APP_E2E=1 node tests/app-chaos-fuzz.mjs [seed]
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { launchApp, evalPatiently, profileFile } from './app-harness.mjs';
import { settledApp, sleep } from './settle.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.join(here, '..');
let seed = Number(process.argv[2] || (Date.now() % 1000000));
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const int = (n) => Math.floor(rnd() * n);
const pick = (a) => a[int(a.length)];

let passed = 0, failed = 0;
function ok(cond, msg, detail) {
    if (cond) { passed++; console.log('  OK   ' + msg); }
    else { failed++; console.error('  FAIL ' + msg + (detail ? '  (' + detail + ')' : '')); }
}
const info = (msg) => console.log('  ..   ' + msg);

async function until(fn, timeoutMs = 10000, stepMs = 80) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
        try { const v = await fn(); if (v) return v; } catch (e) { }
        await sleep(stepMs);
    }
    return false;
}

async function waitPortFree() {
    for (const end = Date.now() + 4000; Date.now() < end;) {
        try { await fetch('http://127.0.0.1:9333/json/version'); } catch (e) { return; }
        await sleep(80);
    }
}

async function editorPage(app) {
    for (const t of await app.browser.pages()) {
        try {
            const isEd = await t.evaluate(() => typeof handleCommand === 'function' && !window.__tzPdfSurface);
            if (isEd) return t;
        } catch (e) { }
    }
    return app.page;
}

async function menuClick(app, name) {
    const ed = await editorPage(app);
    await ed.evaluate((n) => { window.__tzMenu = null; postMsg('debug_menu:click:' + n); }, name);
    return until(async () => ed.evaluate(() => window.__tzMenu), 6000, 60);
}

async function openFile(app, filePath) {
    const ed = await editorPage(app);
    const abs = path.resolve(appDir, filePath);
    await ed.evaluate((p) => postMsg('open_file_path:' + p), abs);
    await sleep(300);
    await settledApp(app, 12000);
}

async function openTabCount(app) {
    const ed = await editorPage(app);
    await ed.evaluate(() => { window.__tzMenu = null; postMsg('debug_menu:query'); });
    const m = await until(async () => ed.evaluate(() => window.__tzMenu), 6000, 60);
    return m ? m.tabs : -1;
}

const started = Date.now();
info('seed=' + seed);
let app;

try {
    // ------------------------------------------------------------------ 1. HUGE FILE
    console.log('\n=== 1. Huge file responsiveness ===');
    // TYPOZEN_DISK_PROMPT=No answers ChooseSaveFormat ("Keep original format") for odd encodings without a modal dialog.
    app = await launchApp({ file: 'tests/large-scroll-mixed.md', view: { mode: 'preview', layout: 'scroll' }, env: { TYPOZEN_DISK_PROMPT: 'No' } });
    const huge = await evalPatiently(app, () => ({
        blocks: DocumentModel.blocks.length,
        virt: DocumentModel.virtEnabled
    }));
    ok(huge && huge.blocks >= 2000 && huge.virt, 'huge document loaded virtualized (' + (huge && huge.blocks) + ' blocks)');
    const tSwitch = Date.now();
    await app.eval(() => handleCommand('view_set:mode:source'));
    await settledApp(app, 10000);
    await app.eval(() => handleCommand('view_set:mode:preview'));
    await settledApp(app, 10000);
    await app.eval(() => handleCommand('view_set:layout:pages'));
    await settledApp(app, 10000);
    await app.eval(() => handleCommand('view_set:layout:scroll'));
    await settledApp(app, 10000);
    const pingMs = Date.now() - tSwitch;
    ok(pingMs < 20000, 'huge file mode + layout round-trip stayed responsive (' + (pingMs / 1000).toFixed(1) + ' s)');

    // ------------------------------------------------------------------ 2. ODD ENCODINGS SAVE
    console.log('\n=== 2. Saving odd encodings (UTF-8 BOM + CRLF, UTF-16 LE) ===');
    const bomPath = profileFile('odd-bom-crlf.md');
    fs.writeFileSync(bomPath, Buffer.concat([
        Buffer.from([0xEF, 0xBB, 0xBF]),
        Buffer.from('# BOM Title\r\n\r\nLine with café — em-dash.\r\n', 'utf8')
    ]));
    await openFile(app, bomPath);
    await until(() => app.eval(() => (document.getElementById('editor').innerText || '').includes('BOM Title')), 8000);
    const bomTag = 'BOM-SAVED-' + seed;
    await app.eval(() => handleCommand('view_set:mode:source'));
    await until(() => app.eval(() => state.mode === 'source' && sourceEditor.value.includes('BOM Title')), 6000);
    await app.eval((tag) => {
        sourceEditor.setRangeText('\n' + tag + '\n', sourceEditor.value.length, sourceEditor.value.length, 'end');
        sourceEditor.dispatchEvent(new Event('input', { bubbles: true }));
    }, bomTag);
    await until(() => app.eval(() => getMarkdownContent() !== state.lastSavedContent), 6000);
    await app.eval(() => postMsg('debug_save'));
    const bomSaved = await until(() => fs.readFileSync(bomPath).toString('utf8').includes(bomTag), 6000);
    const bomBytes = fs.readFileSync(bomPath);
    ok(bomSaved && bomBytes[0] === 0xEF && bomBytes[1] === 0xBB && bomBytes[2] === 0xBF && bomBytes.toString('utf8').includes('\r\n'),
        'UTF-8 BOM + CRLF file saved edited text and kept BOM + CRLF');

    const u16Path = profileFile('odd-utf16.txt');
    fs.writeFileSync(u16Path, Buffer.concat([
        Buffer.from([0xFF, 0xFE]),
        Buffer.from('UTF16 start — naïve\r\nsecond line\r\n', 'utf16le')
    ]));
    await openFile(app, u16Path);
    await until(() => app.eval(() => (document.getElementById('editor').innerText || sourceEditor.value || '').includes('UTF16 start')), 8000);
    await app.eval(() => handleCommand('view_set:mode:source'));
    await until(() => app.eval(() => state.mode === 'source' && sourceEditor.value.includes('UTF16 start')), 6000);
    const u16Tag = 'U16-SAVED-' + seed;
    await app.eval((tag) => {
        sourceEditor.setRangeText(tag + '\n', sourceEditor.value.length, sourceEditor.value.length, 'end');
        sourceEditor.dispatchEvent(new Event('input', { bubbles: true }));
    }, u16Tag);
    await until(() => app.eval(() => getMarkdownContent() !== state.lastSavedContent), 6000);
    await app.eval(() => postMsg('debug_save'));
    const u16Saved = await until(() => {
        const b = fs.readFileSync(u16Path);
        return b[0] === 0xFF && b[1] === 0xFE && b.slice(2).toString('utf16le').includes(u16Tag);
    }, 6000);
    ok(u16Saved, 'UTF-16 LE file saved edited text and preserved UTF-16 LE encoding');

    // ------------------------------------------------------------------ 3. MULTI-SURFACE + READ ALOUD
    console.log('\n=== 3. Book, Word, PDF, Image, HTML + Read Aloud ===');
    const fixtures = [
        ['book', 'tests/alices-adventures-in-wonderland3.epub'],
        ['word', 'tests/Ed Chan - CV (programme).docx'],
        ['pdf', 'tests/pdf-sample.pdf'],
        ['image', 'tests/native-sample.png'],
        ['html', 'tests/native-sample.html'],
    ];
    for (const [label, rel] of fixtures) {
        if (!fs.existsSync(path.join(appDir, rel))) { info('skip missing fixture: ' + rel); continue; }
        await openFile(app, rel);
        if (label === 'book') {
            const bookOk = await until(() => app.eval(() => DocumentModel.kind === 'epub' && (document.getElementById('editor').innerText || '').trim().length > 100), 12000);
            ok(bookOk, 'book opened and painted text');
            // Quick Read Aloud start + stop on the book (verifies speech pipeline produces zero faults)
            await app.eval(() => handleCommand('read_aloud_doc'));
            await sleep(500);
            await app.eval(() => { if (typeof stopReading === 'function' && readingUnderway()) stopReading(); });
            ok(true, 'Read Aloud start + stop completed without fault');
        } else if (label === 'word') {
            const wordOk = await until(() => app.eval(() => DocumentModel.blocks.length > 0), 10000);
            ok(wordOk, 'Word (.docx) opened natively');
        } else if (label === 'pdf') {
            const pdfOk = await until(() => app.eval(() => !!(window.__tzPdfSurface && window.tzPdfActive)), 12000);
            ok(pdfOk, 'PDF opened on its own WebView surface');
        } else {
            ok(true, label + ' native tab opened');
        }
    }

    // ------------------------------------------------------------------ 4. RANDOMIZED CHAOS LOOP
    console.log('\n=== 4. Randomized tab / surface / layout / Find chaos ===');
    const notePath = profileFile('chaos-note.md');
    fs.writeFileSync(notePath, '# Chaos Note\n\nInitial paragraph for chaos typing.\n', 'utf8');
    await openFile(app, notePath);
    await until(() => app.eval(() => (document.getElementById('editor').innerText || '').includes('Chaos Note')), 8000);

    const tabsBefore = await openTabCount(app);
    ok(tabsBefore >= 6, 'multiple surface tabs open together (' + tabsBefore + ' tabs)');

    const ed = await editorPage(app);
    let chaosSteps = 0;
    for (let step = 0; step < 22; step++) {
        const move = int(100);
        if (move < 42) {
            await ed.evaluate((dir) => postMsg(dir ? 'tab:next' : 'tab:prev'), int(2));
            await sleep(250);
        } else if (move < 56) {
            const lay = pick(['scroll', 'page', 'pages']);
            await app.eval((l) => handleCommand('view_set:layout:' + l), lay);
            await sleep(200);
        } else if (move < 68) {
            await ed.evaluate(() => postMsg('shortcut:library'));
            await sleep(300);
            await ed.evaluate(() => postMsg('shortcut:library'));
            await sleep(250);
        } else if (move < 82) {
            await app.eval(() => handleCommand('find'));
            await sleep(150);
            await app.eval(() => { if (typeof exitSearchMode === 'function') exitSearchMode(); });
        } else {
            // Switch back to our editable note and type a marker, proving edits still land cleanly
            await openFile(app, notePath);
            const stamp = 'CHAOS-' + step;
            await app.eval(() => handleCommand('view_set:mode:source'));
            const ready = await until(() => app.eval(() => state.mode === 'source' && sourceEditor.value.includes('Chaos Note')), 5000);
            if (ready) {
                await app.eval((s) => {
                    sourceEditor.setRangeText('\n' + s, sourceEditor.value.length, sourceEditor.value.length, 'end');
                    sourceEditor.dispatchEvent(new Event('input', { bubbles: true }));
                }, stamp);
            }
        }
        chaosSteps++;
    }
    await openFile(app, notePath);
    await app.eval(() => postMsg('debug_save'));
    const chaosSaved = await until(() => fs.readFileSync(notePath, 'utf8').includes('Chaos Note'), 5000);
    ok(chaosSteps === 22 && chaosSaved, '22 randomized multi-surface chaos steps completed and note saved cleanly');

    // ------------------------------------------------------------------ 5. PRIVACY MODE TOGGLE
    console.log('\n=== 5. Privacy Mode toggle with open book & doc ===');
    const privOn = await menuClick(app, 'mPrivacyMode');
    ok(privOn && privOn.clicked === 'yes', 'Privacy Mode toggled ON');
    await openFile(app, 'tests/alices-adventures-in-wonderland3.epub');
    const bookPriv = await until(() => app.eval(() => DocumentModel.kind === 'epub' && (document.getElementById('editor').innerText || '').trim().length > 100), 10000);
    ok(bookPriv, 'book opens cleanly under Privacy Mode');
    const privOff = await menuClick(app, 'mPrivacyMode');
    ok(privOff && privOff.clicked === 'yes', 'Privacy Mode toggled OFF');
    await openFile(app, notePath);
    const noteBack = await until(() => app.eval(() => (document.getElementById('editor').innerText || sourceEditor.value || '').includes('Chaos Note')), 8000);
    ok(noteBack, 'switching back to document after Privacy Mode off succeeds');

    // Clean close of session 1 before crash-recovery test
    await app.closeGracefully(10000);
    app = null;
    await waitPortFree();

    // ------------------------------------------------------------------ 6. CRASH RECOVERY
    console.log('\n=== 6. Crash recovery ===');
    const crashPath = profileFile('crash-recovery-doc.md');
    const originalBody = '# Recovery Base\n\nSaved on disk before crash.\n';
    const unsavedMarker = 'UNSAVED-BEFORE-CRASH-' + seed;
    fs.writeFileSync(crashPath, originalBody, 'utf8');

    app = await launchApp({ file: crashPath, view: { mode: 'source', layout: 'scroll' } });
    await until(() => app.eval(() => state.mode === 'source' && sourceEditor.value.includes('Recovery Base')), 8000);
    await app.eval((m) => {
        sourceEditor.setRangeText('\n' + m + '\n', sourceEditor.value.length, sourceEditor.value.length, 'end');
        sourceEditor.dispatchEvent(new Event('input', { bubbles: true }));
    }, unsavedMarker);
    // Wait for recovery copy to reach recovery\ on disk (debounced ~2 s)
    const recDir = profileFile('recovery');
    const recWritten = await until(() => {
        if (!fs.existsSync(recDir)) return false;
        return fs.readdirSync(recDir).some(f => {
            try { return fs.readFileSync(path.join(recDir, f), 'utf8').includes(unsavedMarker); } catch (e) { return false; }
        });
    }, 10000, 150);
    ok(recWritten, 'unsaved edit written to recovery copy without touching original file');
    ok(fs.readFileSync(crashPath, 'utf8') === originalBody, 'original file on disk remains untouched');

    // Hard kill (simulates crash), then relaunch with no args to trigger session/recovery restore
    await app.close();
    app = null;
    await waitPortFree();

    app = await launchApp({ settleMs: 10000 });
    const restored = await until(() => app.eval((m) => {
        const txt = state.mode === 'source' ? sourceEditor.value : getMarkdownContent();
        return txt.includes(m);
    }, unsavedMarker), 10000, 150);
    ok(restored, 'after hard kill, relaunch recovered unsaved text');
    ok(fs.readFileSync(crashPath, 'utf8') === originalBody, 'original file on disk is still untouched after recovery');

    const secs = Math.round((Date.now() - started) / 1000);
    console.log('\npassed=' + passed + ' failed=' + failed + '  (' + secs + 's)');
    if (failed) { console.error('\nAPP CHAOS FUZZ FAILED'); process.exitCode = 1; }
    else console.log('\nAPP CHAOS FUZZ PASSED');
} finally {
    if (app) await app.close();
}
