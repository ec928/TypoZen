/**
 * Drive the real TypoZen.exe, not a copy of its page in a browser.
 *
 * Why this exists
 * ---------------
 * Column switching was "fixed" five or six times. Every one of those fixes was verified
 * by loading TypoZen_Template.html into headless Chrome, where the fault does not
 * happen -- so the suite went green and the application stayed broken. That process
 * cannot converge: it tests a different program from the one being shipped.
 *
 * The differences that matter are all outside the page:
 *   - the WPF shell owns the window, so the real viewport is not the browser viewport
 *   - the host sets zoom, restores window geometry, and pushes commands over IPC
 *   - focus moves between WPF chrome and the WebView, which moves the caret
 *   - the window is whatever size the user left it, and page counts follow from that
 *
 * TypoZen.exe --debug opens the DevTools protocol on a fixed port; this attaches to it
 * with puppeteer. Everything a test does here runs against the shipped binary.
 *
 * Usage:
 *   import { launchApp } from './app-harness.mjs';
 *   const app = await launchApp({ file: 'tests/large-scroll-mixed.md' });
 *   await app.eval(() => handleCommand('view_set:layout:pages'));
 *   await app.close();
 *
 * options.env is merged into the child environment (TYPOZEN_PROFILE_DIR still wins).
 * Used by disk-conflict-app.mjs for TYPOZEN_DISK_PROMPT=Yes|No|Cancel.
 *
 * A fault in the app's log fails the suite, unless options.faultsExpected (true, or the ones expected).
 */
import { spawn, execSync, execFileSync } from 'child_process';
import { readFaultLog } from './fault-watch.mjs';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer-core';
import { settled } from './settle.mjs';
import { setLayout } from './layouts.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const appDir = path.join(__dirname, '..');
// On battery Windows runs what has no window on screen at a third of the speed: asked not to, for this run (the smoke test: over 90 s, then 59 s).
if (!process.env.TYPOZEN_FULL_SPEED) {
    spawn('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(appDir, 'tools', 'Full-Speed.ps1'),
        '-RootPid', String(process.pid)], { stdio: 'ignore', windowsHide: true }).unref();
}
const PORT = 9333;                 // must match Program.RemoteDebugPort
// Which build gets driven. Defaults to the loose project-root build; set TYPOZEN_EXE to
// point at a proven staging copy (bin\TypoZen.exe) or the deployed app, so a suite can
// exercise the binary that actually ships rather than only the one just compiled.
// NOTE: this covers loose builds only. A registered MSIX does not launch from a path like
// this, so it is NOT yet reachable -- that gap is open and unproven.
const EXE = process.env.TYPOZEN_EXE || path.join(appDir, 'TypoZen.exe');
// Hidden-desktop launching is ON by default: a full app-tier run otherwise pops 60
// windows to the foreground, and press() raises the window on every keystroke. Opt out
// with TYPOZEN_HIDDEN_DESKTOP=0, or per launch with launchApp({ visible: true }) --
// which the UI Automation suites must do, because a UIA client can only see windows on
// its own desktop (shell-ui.ps1 reports "TypoZen is not running" otherwise).
function hiddenDesktopWanted(options) {
    if (options && options.visible) return false;
    return process.env.TYPOZEN_HIDDEN_DESKTOP !== '0';
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/**
 * A throwaway profile for THIS suite, via TYPOZEN_PROFILE_DIR.
 *
 * Every suite used to read and write the reader's own %LOCALAPPDATA%\TypoZen_Cache, which
 * is wrong twice over. It made suites depend on each other -- bookmark-store asserts the
 * store holds exactly one line, so it passed or failed on whether bookmark-pane or
 * book-position had run first, and both directions were observed on the same commit. And
 * it meant running the tests left fixture bookmarks and fixture reading positions in the
 * reader's real profile, which is not something a test run is allowed to do.
 *
 * One directory per node process, so a suite that relaunches the app (session restore,
 * "it comes back on the next launch") still sees its own previous session -- that is the
 * thing those suites measure -- while the next suite starts from nothing.
 */
export const profileDir = path.join(os.tmpdir(), 'typozen-e2e-' + process.pid);

/** Every app process launchApp started in this run -- the only ones killSuiteApps may end. */
const _launched = new Set();

/**
 * End every TypoZen this suite started that is still running, by the process it launched --
 * never by name, so another TypoZen is never touched. For a deadline handler: an app whose
 * page has hung does not close when asked. Returns how many were ended.
 *
 * It first matched the throwaway profile folder in the command line, which only worked when
 * the suite happened to open a file inside that folder: the profile is passed in the
 * environment. harness-kill-app.mjs found that (2026-09-29).
 */
export function killSuiteApps() {
    let n = 0;
    for (const child of _launched) {
        let alive = false;
        try { process.kill(child.pid, 0); alive = true; } catch (e) { }
        if (!alive) continue;
        try { killOwn(child); n++; } catch (e) { }
    }
    return n;
}

// Nothing this run started outlives it, however it ends. On 2026-12-06 core-smoke's second
// launch failed after the app had started, so the suite never held the app to close it: it
// stayed open on the hidden desktop, and every app check after it refused to run ("TypoZen.exe
// is already running"). Only the processes this run launched, by pid.
process.on('exit', () => { try { killSuiteApps(); } catch (e) { } });

/** A file inside this suite's throwaway profile (bookmarks.txt, book_positions.txt, …). */
export function profileFile(name) {
    return path.join(profileDir, name);
}

let _profileReady = false;
function ensureProfile() {
    if (_profileReady) return;
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (e) { }
    fs.mkdirSync(profileDir, { recursive: true });
    _profileReady = true;
    // Deleted by a process of its own: the 2 to 3 seconds it takes counted against the version smoke.
    const sweep = () => {
        try { spawn('cmd', ['/c', 'rd', '/s', '/q', profileDir], { detached: true, stdio: 'ignore', windowsHide: true }).unref(); } catch (e) { }
    };
    process.on('exit', sweep);
}

// At import, not at first launch: several suites seed the profile before starting the app
// (privacy-app writes window_state.json to prove the flags are honoured), and they cannot
// write into a directory that does not exist yet.
ensureProfile();

/**
 * Is a TypoZen already running that we did not start?
 *
 * This matters because TypoZen is single-instance: a second launch hands its file to the
 * first process and exits, so the harness cannot attach to anything. The original
 * response was to taskkill TypoZen.exe before every launch -- which force-killed a real
 * session, mid-edit, with no warning, whenever a test ran. That is not the harness's
 * call to make.
 */
function isAppRunning() {
    try {
        const out = execSync('tasklist /FI "IMAGENAME eq TypoZen.exe" /NH', { encoding: 'utf8' });
        return /TypoZen\.exe/i.test(out);
    } catch (e) { return false; }
}

/** Ask a waiting Fast Start copy to leave, the way the installer does. An open window stays. */
export function unloadWaiting() {
    try {
        execFileSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
            path.join(appDir, 'tools', 'Unload-Waiting.ps1')], { stdio: 'ignore' });
    } catch (e) { }
}

/** Is this process still there? */
function pidAlive(pid) {
    return isAlive(pid);    // tasklist took a third of a second to say the same
}

/** Kill only what this harness started. */
function killOwn(child) {
    if (child && child.pid) {
        try { execSync('taskkill /PID ' + child.pid + ' /T /F', { stdio: 'ignore' }); } catch (e) { }
    }
}

async function waitForDevTools(timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    let lastErr = null;
    while (Date.now() < deadline) {
        try {
            const res = await fetch('http://127.0.0.1:' + PORT + '/json/version');
            if (res.ok) return await res.json();
        } catch (e) { lastErr = e; }
        await sleep(80);
    }
    throw new Error('TypoZen did not open the DevTools port ' + PORT + ' within ' +
        timeoutMs + 'ms. Was it built with the --debug remote-debugging change? ' +
        (lastErr ? lastErr.message : ''));
}

function isProtocolTimeout(e) {
    const m = (e && e.message) || '';
    return /timed out|ProtocolError/i.test(m) || (e && e.name === 'ProtocolError');
}

/**
 * Ask the page something. Retry if the call itself threw.
 *
 * One evaluate is one CDP call with one protocolTimeout. A suite that parks inside
 * the page -- seek, await sleep, measure, all in one call -- deadlocks against itself:
 * the page cannot finish the work the call started until the call returns, and the call
 * cannot return until the work finishes. Do not raise protocolTimeout (tried at 600s;
 * it does not work).
 *
 * Never abandon an in-flight evaluate and send another. Puppeteer cannot cancel
 * Runtime.callFunctionOn; the abandoned call keeps running and the retry queues
 * behind it. That is the Xeelee density stall: stacked remounts, then ProtocolError
 * at 180s. If this attempt is still running when `perTry` elapses, wait it out.
 * A ProtocolError is the session, not a busy page -- rethrow it.
 */
export async function evalPatiently(app, fn, arg, opts) {
    const perTry = (opts && opts.perTry) || 3000;
    const timeout = (opts && opts.timeout) || 25000;
    const every = (opts && opts.every) || 250;
    const deadline = Date.now() + timeout;
    let tries = 0, lastErr = null;
    while (Date.now() < deadline) {
        tries++;
        const attempt = (arg === undefined ? app.eval(fn) : app.eval(fn, arg));
        const raced = await Promise.race([
            attempt.then(v => ({ ok: true, v }), e => ({ ok: false, err: e })),
            new Promise(r => setTimeout(() => r({ tick: true }), perTry))
        ]);
        if (raced.tick) {
            try { return await attempt; }
            catch (e) {
                if (isProtocolTimeout(e)) throw e;
                lastErr = e;
                await sleep(every);
                continue;
            }
        }
        if (raced.ok) return raced.v;
        if (isProtocolTimeout(raced.err)) throw raced.err;
        lastErr = raced.err;
        await sleep(every);
    }
    throw new Error('page never answered after ' + tries + ' attempts over '
        + Math.round(timeout / 1000) + 's'
        + (lastErr ? ' (last error: ' + lastErr.message + ')' : ' (main thread busy)'));
}

/**
 * Set TYPOZEN_HIDDEN_DESKTOP=1 to launch the app on a second Windows desktop, so its
 * window never appears on the one the user is looking at and cannot take focus from
 * what they are doing.
 *
 * This tier drives the app over the DevTools protocol on a TCP port, which does not
 * care which desktop anything is on -- but a full run makes 60 launchApp calls, and
 * press() below calls bringToFront() on every keystroke because WebView2 drops keys to
 * an unfocused window. Unhidden, that is a window stealing focus every half minute for
 * half an hour. A second desktop is the only option that fixes all of it at once:
 * minimising throttles WebView2's rendering, and off-screen placement is refused by
 * RestoreWindowState by design so a user cannot lose their window.
 *
 * Returns a { pid, kill } shim so killOwn() and close() work unchanged.
 */
export function spawnOnHiddenDesktop(args, env, exe) {
    const script = path.join(appDir, 'tools', 'Start-OnHiddenDesktop.ps1');
    if (!fs.existsSync(script)) throw new Error('Start-OnHiddenDesktop.ps1 not found at ' + script);

    const envArg = Buffer.from(JSON.stringify(env), 'utf8').toString('base64');
    const argsArg = Buffer.from(JSON.stringify(args), 'utf8').toString('base64');

    const cmd = 'powershell -NoProfile -ExecutionPolicy Bypass -File "' + script + '"'
        + ' -Exe "' + (exe || EXE) + '"'
        + ' -ArgsBase64 ' + argsArg
        + ' -WorkingDirectory "' + appDir + '"'
        + ' -EnvBase64 ' + envArg;
    if (process.env.TYPOZEN_HIDDEN_DEBUG === '1') {
        console.error('[hidden-desktop] args: ' + JSON.stringify(args));
        console.error('[hidden-desktop] cmd : ' + cmd);
    }
    const out = execSync(cmd, { encoding: 'utf8' });

    const pid = parseInt(String(out).trim().split(/\r?\n/).pop(), 10);
    if (!pid) throw new Error('hidden-desktop launch returned no pid: ' + out);
    return { pid, kill: () => {} };
}

const POWERSHELL = path.join(process.env.SystemRoot || 'C:\\Windows',
    'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

/** process.kill(pid, 0) throws once the process has exited. */
function isAlive(pid) {
    try { process.kill(pid, 0); return true; } catch (e) { return false; }
}

async function waitForExit(pid, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (!isAlive(pid)) return true;
        await sleep(100);
    }
    return !isAlive(pid);
}

/**
 * Close the window the way a user does, so the Closed handler runs.
 *
 * close() kills, which is the crash path: anything the app does on exit never happens.
 * Finding the window goes through EnumWindows, which only sees the calling thread's
 * desktop -- so from here nothing on the hidden desktop is visible, and the old
 * CloseMainWindow call silently did nothing. For a hidden launch Close-AppWindow.ps1 runs
 * in a PowerShell started on that same desktop. Only the PID this harness launched is
 * touched, never a TypoZen the user has open.
 */
function requestClose(pid, hidden, size) {
    const psArgs = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
        path.join(appDir, 'tools', 'Close-AppWindow.ps1'), '-ProcessId', String(pid)].concat(size ? ['-Size', size] : []);
    try {
        if (hidden) spawnOnHiddenDesktop(psArgs, {}, POWERSHELL);
        else execFileSync(POWERSHELL, psArgs, { stdio: 'ignore' });
    } catch (e) { }
}

/**
 * Launch TypoZen.exe --debug and attach.
 * @param {{file?:string, width?:number, height?:number, settleMs?:number,
 *          view?:true|{mode?:string,scroll?:string,columns?:number},
 *          env?:Record<string,string>, args?:string[]}} options
 */
export async function launchApp(options) {
    const before = new Set(_launched);
    try {
        return await launchAppOnce(options);
    } catch (e) {
        // The app started, then attaching to it failed: the caller never gets it to close, so
        // end it here, and wait until it has gone so a second try is not refused.
        for (const c of _launched) {
            if (before.has(c)) continue;
            killOwn(c);
            const end = Date.now() + 5000;
            while (Date.now() < end && c.pid && pidAlive(c.pid)) await sleep(100);
        }
        throw e;
    }
}

async function launchAppOnce(options) {
    options = options || {};
    if (!fs.existsSync(EXE)) throw new Error('TypoZen.exe not found - run Build_TypoZen.ps1 first');

    // Never kill a session we did not start. Single-instance means we genuinely cannot
    // attach while one is open, so say so and stop rather than take the window away.
    // A copy waiting unseen (Fast Start) has no window and nothing to lose: it is asked to go.
    let running = isAppRunning();
    if (running) { unloadWaiting(); running = isAppRunning(); }
    if (running) {
        if (process.env.TYPOZEN_E2E_KILL === '1') {
            try { execSync('taskkill /IM TypoZen.exe /F', { stdio: 'ignore' }); } catch (e) { }
            await sleep(600);
        } else {
            throw new Error(
                'TypoZen.exe is already running.\n' +
                '  These tests drive the application directly and TypoZen is single-instance,\n' +
                '  so they cannot attach while a window is open. Close it and run again.\n' +
                '  If that instance is disposable, set TYPOZEN_E2E_KILL=1 to end it first.');
        }
    }

    const args = ['--debug'];
    if (options.file) {
        args.push(path.isAbsolute(options.file) ? options.file : path.join(appDir, options.file));
    }
    // Extra command-line arguments, for the shapes ZenSeek launches with (--search, --line).
    if (options.args) for (const a of options.args) args.push(a);

    ensureProfile();
    const childEnv = Object.assign({}, options.env || {}, { TYPOZEN_PROFILE_DIR: profileDir });
    const hidden = hiddenDesktopWanted(options);
    const child = hidden
        ? spawnOnHiddenDesktop(args, childEnv)
        : spawn(EXE, args, {
            cwd: appDir,
            detached: false,
            stdio: 'ignore',
            env: Object.assign({}, process.env, childEnv)
        });
    // A hidden app is outside this process's tree: whoever kills this run reads this to end it too.
    try { fs.writeFileSync(path.join(profileDir, 'app.pid'), String(child.pid)); } catch (e) { }
    _launched.add(child);
    await waitForDevTools(45000);

    const browser = await puppeteer.connect({
        browserURL: 'http://127.0.0.1:' + PORT,
        defaultViewport: null,          // the WPF window decides the viewport, not us
        // Left at puppeteer's 180s default on purpose. It was raised to 600s to get
        // epub-open-app past a ProtocolError, on the assumption that the omnibus was
        // merely slow. It is not merely slow: goToModelBlock() into the middle of the
        // 45,390-block Xeelee omnibus does not finish, and all a longer timeout bought
        // was a ten-minute wait for the same failure. A timeout that fires is a timeout
        // doing its job -- see docs/known-issues.md.
        protocolTimeout: 180000
    });

    // The editor page is the one that is not the PDF reader. The PDF reader is a second
    // copy of the template and also has handleCommand; attaching to it at launch would
    // settle the wrong document. While a PDF is on screen, eval follows that page.
    let page = null;
    const deadline = Date.now() + 20000;
    while (!page && Date.now() < deadline) {
        for (const t of await browser.pages()) {
            try {
                const kind = await t.evaluate(() => (
                    typeof handleCommand === 'function'
                        ? (window.__tzPdfSurface ? 'pdf' : 'editor')
                        : ''
                ));
                if (kind === 'editor') { page = t; break; }
            } catch (e) { }
        }
        if (!page) await sleep(80);
    }
    if (!page) throw new Error('Attached, but no page exposing handleCommand was found');

    let current = page;
    async function surfacePage() {
        let editor = null;
        let pdf = null;
        let pages;
        try { pages = await browser.pages(); } catch (e) { return current; }
        for (const t of pages) {
            try {
                const kind = await t.evaluate(() => {
                    if (typeof handleCommand !== 'function') return '';
                    if (window.__tzPdfSurface && window.__tzPdfShown && window.tzPdfActive) return 'pdf';
                    if (window.__tzPdfSurface) return '';
                    return 'editor';
                });
                if (kind === 'pdf') pdf = t;
                else if (kind === 'editor') editor = t;
            } catch (e) { }
        }
        current = pdf || editor || current;
        return current;
    }

    // settleMs is a timeout cap, not a mandatory sleep. A 6s launch wait that was
    // guessed for a slow machine is how every app suite idled 6s on a fast one.
    const settleCap = options.settleMs == null ? 8000 : options.settleMs;
    if (settleCap > 0) await settled(page, settleCap);

    // Pin the view, for suites that assume one.
    //
    // TypoZen restores whatever layout the last session was left in, so a suite that
    // assumes scrolling 1-column passes or fails depending on what ran before it. That is
    // not hypothetical: book-to-markdown and annotations both went from green to red
    // between two runs on the same commit, because probe runs in between had left the app
    // in 2-column Pages. A suite reading its predecessor's leftovers is a suite reporting
    // on the wrong program.
    //
    // Opt in, not automatic: several suites test Pages deliberately and set the layout
    // themselves, and book-position-app is ABOUT what survives a restart, so normalising
    // for everyone would break the thing it measures.
    if (options.view) {
        const v = options.view === true
            ? { mode: 'preview', layout: 'scroll' }
            : options.view;
        if (v.mode) {
            await page.evaluate((m) => handleCommand('view_set:mode:' + m), v.mode);
            await settled(page, settleCap > 0 ? settleCap : 8000);
        }
        if (v.layout) {
            await setLayout(page, v.layout);
            await settled(page, settleCap > 0 ? settleCap : 8000);
        }
    }

    const checkLog = () => { if (options.faultsExpected !== true) readFaultLog(profileFile('debug.log'), options.faultsExpected); };
    return {
        pid: child.pid,
        get page() { return current; },
        browser: browser,
        /** The editor page, or the PDF reader while a PDF is on screen. */
        surface: () => surfacePage(),
        /** Run a function inside the real app. */
        eval: async (fn, ...a) => (await surfacePage()).evaluate(fn, ...a),
        press: async (key) => {
            const p = await surfacePage();
            await p.bringToFront().catch(() => { });
            await p.keyboard.press(key);
        },
        /** Size of the actual document viewport, which is not the window size. */
        viewport: async () => (await surfacePage()).evaluate(() => ({
            editorW: document.getElementById('editor').clientWidth,
            editorH: document.getElementById('editor').clientHeight,
            mainH: document.getElementById('main-container').clientHeight,
            innerH: window.innerHeight
        })),
        close: async () => {
            try { await browser.disconnect(); } catch (e) { }
            try { child.kill(); } catch (e) { }
            // Only our own process tree, so a session opened alongside is left alone.
            killOwn(child);
            // Return once it has actually gone. taskkill returns before the process has
            // exited (135 ms vs 245 ms, measured 2026-10-07), and a suite that launches again
            // straight away -- book-position-app's third session -- found it still there and
            // refused with "TypoZen.exe is already running". At most 5 s.
            const end = Date.now() + 5000;
            while (Date.now() < end && child && child.pid && pidAlive(child.pid)) await sleep(100);
            checkLog();
        },
        /** Give the window another size ('800x640'), as dragging its corner would. */
        resize: (size) => requestClose(child.pid, hidden, size),
        /** Ask the window to close and wait for the process to exit. True if it exited on
         *  its own; false if it was still running at the deadline and had to be killed. */
        closeGracefully: async (timeoutMs) => {
            try { await browser.disconnect(); } catch (e) { }
            requestClose(child.pid, hidden);
            const exited = await waitForExit(child.pid, timeoutMs || 10000);
            if (!exited) {      // its logs go with the profile: kept, or nobody can say why
                const kept = fs.mkdtempSync(path.join(os.tmpdir(), 'typozen-stuck-'));
                for (const f of fs.readdirSync(profileDir)) if (f.endsWith('.log')) fs.copyFileSync(path.join(profileDir, f), path.join(kept, f));
                console.log('  ..   it did not close; its logs are in ' + kept);
            }
            if (!exited) killOwn(child);
            checkLog();
            return exited;
        }
    };
}

/**
 * What DevTools cannot reach: the app's own dialogs and the clipboard (app-hands.ps1, on the app's desktop).
 * hand('press', 'Save') a button of a prompt; ('save', path) the Save As dialog; 
 * ('keep') and ('restore') the clipboard. '' when it was not there within ms.
 */
export async function hands(appOf) {
    const b64 = (o) => Buffer.from(JSON.stringify(o), 'utf8').toString('base64');
    const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'app-hands.ps1'),
        '-Dir', profileDir, '-Owner', String(process.pid)];
    // Not spawnOnHiddenDesktop: it waits for the output to close, and this stays.
    spawn(POWERSHELL, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(appDir, 'tools', 'Start-OnHiddenDesktop.ps1'),
        '-Exe', POWERSHELL, '-ArgsBase64', b64(args)], { stdio: 'ignore', windowsHide: true });
    let n = 0;
    return async (what, arg, ms = 4000) => {
        for (const end = Date.now() + 20000; !fs.existsSync(profileFile('hands.ready'));) {
            if (Date.now() > end) throw new Error('the dialog helper did not start');
            await sleep(30);
        }
        const app = appOf(), i = n++, out = profileFile('hands.' + i + '.out'), cmd = profileFile('hands.' + i + '.cmd');
        fs.writeFileSync(cmd + '~', JSON.stringify({ do: what, arg: arg || '', ms, pid: app ? app.pid : 0 }));
        fs.renameSync(cmd + '~', cmd);
        for (const end = Date.now() + ms + 8000; !fs.existsSync(out);) {
            if (Date.now() > end) throw new Error('the dialog helper did not answer: ' + what);
            await sleep(15);
        }
        const r = fs.readFileSync(out, 'utf8');
        if (/^error: /.test(r)) throw new Error('the dialog helper: ' + r);
        return r;
    };
}

export { sleep };
