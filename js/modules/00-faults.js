// TypoZen module: 00-faults.js
// Classic script, loaded first; the Library's page loads it too. Load order: js/modules/load-order.json.
//
// Where every error in the page ends (docs/architecture.md, "Errors: one door"). The browser stops
// the one listener or timer that failed and hands its error to the two listeners below, so the
// code itself catches nothing it has no better answer to. The host writes a fault to debug.log
// always, with or without --debug, and not in Privacy Mode; the tests fail on one.

(function () {
    const MOST = 50;                 // different faults in one run: past that the log says nothing new
    const said = new Set(), seen = new WeakSet();

    /** Report a fault. `where` says what was being done. The same one is reported once. Never throws. */
    window.tzLogException = function (where, err) {
        if (err && typeof err === 'object') { if (seen.has(err)) return; seen.add(err); }     // reported on its way up
        const what = err && err.message ? (err.name || 'Error') + ': ' + err.message : String(err || '');
        const text = where + ': ' + what.slice(0, 400);
        if (said.has(text) || said.size >= MOST) return;
        said.add(text);
        const at = String((err && err.stack) || '').split('\n').filter(l => /^\s*at /.test(l)).slice(0, 6)
            .map(l => l.trim().replace(/\(?https?:\/\/[^/]+\/|\(?file:\/\/\/\S*\/(?=js\/)/, '(').replace(/\?[^:)]*/, '')).join(' < ');
        const line = text + (at ? '  ' + at : '');
        console.error('TZ FAULT ' + line);
        if (window.addDebugLog) window.addDebugLog(line);
        const host = window.chrome && window.chrome.webview;
        if (host) host.postMessage('fault:' + line.replace(/[\r\n]+/g, ' '));
    };

    /**
     * The document may be half changed by what failed: the host stops writing to files by itself, as
     * it does after a fault of its own (DocumentStateSuspect). Saving by hand still works.
     */
    window.tzDocumentSuspect = function (where, err) {
        window.tzLogException(where, err);
        const host = window.chrome && window.chrome.webview;
        if (host) host.postMessage('document_suspect');
    };

    /**
     * The one way to go on in silence, for what fails in ordinary use. `why` says when that is.
     * The answer of `fn`, or `otherwise` when it fails; so too when it gives a promise.
     */
    window.tzMayFail = function (why, fn, otherwise) {
        try {
            const got = fn();
            return got && typeof got.then === 'function' ? got.then(null, function () { return otherwise; }) : got;
        } catch (e) { return otherwise; }
    };

    /** Kept in the page for the next start. The browser refuses when its store is full or off, and the app has its own copy. */
    window.tzKeep = function (key, value) {
        tzMayFail('the store may be full or off', function () { localStorage.setItem(key, value); });
    };

    window.addEventListener('error', function (e) {
        // Not a fault: the browser put off telling an observer to the next frame. It carries no error.
        if (!e.error && /^ResizeObserver loop/.test(e.message || '')) return;
        window.tzLogException('uncaught', e.error || (e.message + ' @ ' + e.filename + ':' + e.lineno));
    });
    window.addEventListener('unhandledrejection', function (e) { window.tzLogException('unhandled promise', e.reason); });
})();
