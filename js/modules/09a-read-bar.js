/* Read Aloud: the reading bar, its captions, and the notices in the corner (09-speech.js). */

// --- The reading bar ---
// While a reading is underway, its controls float at the bottom of the page instead of
// growing the toolbar: Previous, Pause, Next, Stop, the voice (its button opens File > Read
// Aloud's own menu, at the bar), the speed, and Stop at end of chapter. The host owns the
// state and sends all of it whenever any of it changes (cmd:read_bar:, PushReadBar).
// Floating, not a strip: a strip would change the page's height and repaginate a book
// mid-reading.
// x0.5 to x2 in steps of 0.1: the same list as File > Read Aloud > Speed.
const READ_BAR_SPEEDS = Array.from({ length: 16 }, (_, i) => Math.round((0.5 + i * 0.1) * 10) / 10);
let _readBarEl = null;
let _readBarState = { show: false, paused: false, voice: '', speed: 1, chapter: false };
window._tzReadSpeed = 1;

// The bar's caption: what the reading is doing when it is not simply playing, on top of the
// bar, so the controls never move. One place for it: while the bar is up, reading messages
// are not popped up as well -- a pop-up sat where the bar is and covered it, and the status
// bar said the same again (Ed, 2026-10-17). Three sources, shown in this order:
//   fail   -- the narrator did not start: the reason, Retry, Close; the bar stays until chosen
//   start  -- an engine loading (Breeze, Qwen, Kokoro): controls but Stop dimmed
//   wait   -- the narrator rendering: "Preparing" dims them too; "Catching up" does not
// and, when none of them, "Paused".
const _readCaption = { fail: null, start: null, wait: null };

/** Is the reading bar up? Then reading messages go to its caption, not a pop-up. */
function readBarLive() { return !!_readBarState.show; }
window.tzReadBarLive = readBarLive;

/** Set (`c` = { text, progress, busy }) or clear (null) one of the caption's sources. */
function readCaption(slot, c) {
    _readCaption[slot] = c || null;
    readBarPaint();
}
window.tzReadCaption = readCaption;

/** "18 s of ~40 s", or "52 s" once past the estimate. */
function readClock(s, estimate) {
    s = Math.max(0, Math.round(s));
    return estimate > 0 && s <= estimate ? s + ' s of ~' + Math.round(estimate) + ' s' : s + ' s';
}

/**
 * A narrator start-up, from the host: { engine, waited, usual } each tick; null when it is
 * up. A first start can run well past the usual time: it says so rather than look stuck.
 */
window.setNarratorStarting = function (json) {
    try {
        if (!json) { readCaption('start', null); return; }
        const o = typeof json === 'string' ? JSON.parse(json) : json;
        const w = Number(o.waited) || 0, usual = Number(o.usual) || 0;
        readCaption('start', {
            text: 'Starting ' + (o.engine || 'the narrator') + ' · ' + readClock(w, usual) +
                  (usual > 0 && w > usual ? ' · a first start takes longer' : ''),
            progress: usual > 0 && w <= usual ? Math.min(0.95, w / usual) : null,
            busy: true
        });
    } catch (e) {}
};

/** The narrator did not start: say why, on the bar, until Retry or Close. */
window.narrateFailed = function (reason) {
    _narrStarting = false;
    readCaption('start', null);
    readCaption('wait', null);
    readCaption('fail', { text: 'Couldn\u2019t start the narrator', title: reason || '', fail: true });
};

function readBarPost(m) { postMsg('host_read_bar:' + m); }

function readBarBuild() {
    const el = document.createElement('div');
    el.id = 'tzReadBar';
    el.hidden = true;
    el.setAttribute('role', 'toolbar');
    el.setAttribute('aria-label', 'Reading aloud');
    el.innerHTML =
        '<button type="button" class="rb-icon" data-a="prev" title="Previous paragraph">\uE892</button>' +
        '<button type="button" class="rb-icon rb-play" data-a="pause" title="Pause">\uE769</button>' +
        '<button type="button" class="rb-icon" data-a="next" title="Next paragraph">\uE893</button>' +
        '<button type="button" class="rb-icon" data-a="stop" title="Stop reading">\uE71A</button>' +
        '<span class="rb-sep"></span>' +
        '<button type="button" class="rb-text rb-voice" data-a="menu" title="Voice and Read Aloud settings">' +
            '<span class="rb-voice-name"></span><span class="rb-caret">\uE70D</span></button>' +
        '<span class="rb-script" hidden style="font-size:11px;opacity:0.75;padding:0 5px;user-select:none;white-space:nowrap;"></span>' +
        '<span class="rb-sep"></span>' +
        '<button type="button" class="rb-icon rb-small" data-a="slower" title="Slower">\uE738</button>' +
        '<span class="rb-speed" title="Reading speed"></span>' +
        '<button type="button" class="rb-icon rb-small" data-a="faster" title="Faster">\uE710</button>' +
        '<span class="rb-sep"></span>' +
        '<button type="button" class="rb-text rb-chapter" data-a="chapter" aria-pressed="false" ' +
            'title="Finish this chapter and stop">End of chapter</button>' +
        '<div class="rb-caption" hidden><span class="rb-caption-text"></span>' +
            '<button type="button" class="rb-text rb-retry" data-a="retry">Retry</button>' +
            '<button type="button" class="rb-text rb-close" data-a="close">Close</button>' +
            '<span class="rb-progress"><span></span></span></div>';
    // A press must not take the caret or the selection from the page.
    el.addEventListener('mousedown', function (e) { e.preventDefault(); });
    el.addEventListener('click', function (e) {
        const b = e.target.closest('button');
        if (b) readBarAct(b.getAttribute('data-a'));
    });
    document.body.appendChild(el);
    return el;
}

function readBarStep(dir) {
    const cur = Number(_readBarState.speed) || 1;
    let i = READ_BAR_SPEEDS.findIndex(function (v) { return v >= cur - 0.001; });
    if (i < 0) i = READ_BAR_SPEEDS.length - 1;
    if (dir > 0) i = READ_BAR_SPEEDS[i] > cur + 0.001 ? i : i + 1;
    else i = i - 1;
    i = Math.max(0, Math.min(READ_BAR_SPEEDS.length - 1, i));
    return READ_BAR_SPEEDS[i];
}

function readBarAct(a) {
    if (a === 'prev') readAloudSkip(-1);
    else if (a === 'next') readAloudSkip(1);
    else if (a === 'pause') readAloudPause();
    else if (a === 'stop') stopReading();
    else if (a === 'menu') {
        // Its tooltip would open behind the menu and show as an empty square at its edge:
        // gone while the menu is up, back when the pointer leaves.
        const vb = _readBarEl && _readBarEl.querySelector('.rb-voice');
        if (vb && vb.title) {
            const t = vb.title;
            vb.removeAttribute('title');
            vb.addEventListener('mouseleave', function () { vb.title = t; }, { once: true });
        }
        readBarPost('menu');
    }
    else if (a === 'chapter') readBarPost('chapter');
    else if (a === 'retry') { readCaption('fail', null); try { speakSelection(_toNarrate); } catch (e) {} }
    else if (a === 'close') { readCaption('fail', null); stopReading(); }
    else if (a === 'slower' || a === 'faster') {
        const v = readBarStep(a === 'faster' ? 1 : -1);
        if (Math.abs(v - (Number(_readBarState.speed) || 1)) < 0.001) return;
        _readBarState.speed = v;          // show it now; the host's answer confirms it
        readBarPaint();
        readBarPost('speed:' + v);
    }
}

function readBarPaint() {
    const s = _readBarState;
    if (!s.show) {
        _readCaption.fail = _readCaption.start = _readCaption.wait = null;
        if (_readBarEl) _readBarEl.hidden = true;
        return;
    }
    if (!_readBarEl) _readBarEl = readBarBuild();
    const el = _readBarEl;
    const play = el.querySelector('.rb-play');
    play.textContent = s.paused ? '\uE768' : '\uE769';
    play.title = s.paused ? 'Resume' : 'Pause';
    el.classList.toggle('rb-paused', !!s.paused);
    el.querySelector('.rb-voice-name').textContent = s.voice || 'Voice';
    const rbScript = el.querySelector('.rb-script');
    if (rbScript) {
        const isNarr = /^(Breeze|Qwen):/.test(s.voice || '');
        const hasCast = isNarr && _narrCast && Object.keys(_narrCast).length > 0;
        if (!hasCast) {
            rbScript.hidden = true;
        } else {
            const bi = ttsBlockOf(_ttsCurrent || _ttsChunks[0]);
            const bounds = chapterBoundsAt(bi >= 0 ? bi : 0);
            const scripted = hasScriptInRange(bounds.start, bounds.end);
            rbScript.hidden = false;
            if (_bgScriptingChapter) {
                rbScript.textContent = 'Scripting\u2026';
                rbScript.title = 'Gemini is scripting dialogue for this chapter in the background';
            } else if (scripted) {
                rbScript.textContent = '\u2713 Scripted';
                rbScript.title = 'Current chapter dialogue is scripted by Gemini';
            } else {
                const aliasCount = _narrCastAliases ? Object.keys(_narrCastAliases).length : 0;
                rbScript.textContent = 'Cast';
                rbScript.title = 'Book cast' + (aliasCount ? ' + ' + aliasCount + ' character aliases' : '') + ' active (this chapter uses local speaker rules)';
            }
        }
    }
    const sp = Number(s.speed) || 1;
    el.querySelector('.rb-speed').textContent = '\u00d7' + (Math.round(sp * 100) / 100);
    el.querySelector('[data-a="slower"]').disabled = sp <= READ_BAR_SPEEDS[0] + 0.001;
    el.querySelector('[data-a="faster"]').disabled = sp >= READ_BAR_SPEEDS[READ_BAR_SPEEDS.length - 1] - 0.001;
    const ch = el.querySelector('.rb-chapter');
    ch.setAttribute('aria-pressed', s.chapter ? 'true' : 'false');
    ch.classList.toggle('on', !!s.chapter);
    // The caption, and the controls that cannot do anything yet dimmed.
    const c = _readCaption.fail || _readCaption.start || _readCaption.wait ||
              (s.paused ? { text: 'Paused' } : null);
    const cap = el.querySelector('.rb-caption');
    cap.hidden = !c;
    if (c) {
        cap.querySelector('.rb-caption-text').textContent = c.text;
        cap.title = c.title || '';
        cap.classList.toggle('rb-fail', !!c.fail);
        cap.querySelector('.rb-retry').hidden = !c.fail;
        cap.querySelector('.rb-close').hidden = !c.fail;
        const bar = cap.querySelector('.rb-progress');
        bar.hidden = c.progress == null;
        if (c.progress != null) bar.firstChild.style.width = Math.round(c.progress * 100) + '%';
    }
    const busy = !!(c && (c.busy || c.fail));
    el.classList.toggle('rb-busy', busy);
    ['prev', 'pause', 'next'].forEach(function (a) { el.querySelector('[data-a="' + a + '"]').disabled = busy; });
    el.hidden = false;
    readBarPlace();
}

/** Centred under the text, not the window: the sidebar is not what is being read. */
function readBarPlace() {
    if (!_readBarEl || _readBarEl.hidden) return;
    const main = document.getElementById('main-container');
    const r = main ? main.getBoundingClientRect() : { left: 0, width: window.innerWidth };
    let hz = 1;
    try { hz = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--host-zoom')) || 1; } catch (e) {}
    _readBarEl.style.left = Math.round((r.left + r.width / 2) * hz) + 'px';
    // No wider than the text area, less a margin each side.
    _readBarEl.style.maxWidth = Math.max(200, Math.round((r.width - 24) * hz)) + 'px';
}
window.addEventListener('resize', readBarPlace);

window.setReadBar = function (json) {
    try {
        const s = typeof json === 'string' ? JSON.parse(json) : json;
        _readBarState = Object.assign(_readBarState, s || {});
        window._tzReadSpeed = Math.max(0.5, Math.min(2, Number(_readBarState.speed) || 1));
        readBarPaint();
    } catch (e) {}
};

let _speechNoticeTimer = 0;
/** A line in the corner of the page, for `ms`, or until the next one or hideSpeechNotice. */
function showSpeechNotice(text, ms) {
    clearTimeout(_speechNoticeTimer);
    if (ms) _speechNoticeTimer = setTimeout(hideSpeechNotice, ms);
    let div = document.getElementById('kokoro-status');
    // Never on top of the reading bar: above it, when it is up.
    const bar = _readBarEl && !_readBarEl.hidden ? _readBarEl.getBoundingClientRect() : null;
    if (!div) {
        div = document.createElement('div');
        div.id = 'kokoro-status';
        div.style.cssText = "position:fixed; bottom:20px; right:20px; background:#111; color:#fff; padding:15px 25px; border-radius:8px; z-index:99999; font-family:sans-serif; box-shadow: 0 4px 12px rgba(0,0,0,0.5);";
        document.body.appendChild(div);
    }
    div.style.bottom = bar ? Math.round(window.innerHeight - bar.top + 44) + 'px' : '20px';
    div.innerText = text;
}
function hideSpeechNotice() {
    clearTimeout(_speechNoticeTimer);
    const div = document.getElementById('kokoro-status');
    if (div) div.remove();
}

