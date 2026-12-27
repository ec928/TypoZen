/**
 * When has the page nothing left to do? A fixed wait guesses; this looks. It runs in the page before
 * the page's own code, counts what is still to come (timers, frames, idle work, requests, running
 * transitions) and answers window.__rest(ms, soon): at rest now, or `ms` gone, whichever is first.
 *
 * `soon`: only what is due within that many ms of now, or of the last time the layout moved, is waited
 * for. Without it, any timer due inside `ms` is, so __rest(500) sees all that a wait of 500 ms would have.
 */
export function watchRest() {
    const later = window.setTimeout.bind(window), drop = window.clearTimeout.bind(window);
    const frame = window.requestAnimationFrame.bind(window), noFrame = window.cancelAnimationFrame.bind(window);
    const timers = new Map(), frames = new Set();
    let busy = 0;
    window.setTimeout = (fn, ms, ...a) => {
        const id = later(() => { timers.delete(id); if (typeof fn === 'function') fn(...a); }, ms);
        timers.set(id, performance.now() + (+ms || 0));
        return id;
    };
    window.clearTimeout = (id) => { timers.delete(id); drop(id); };
    window.requestAnimationFrame = (fn) => { const id = frame((t) => { frames.delete(id); fn(t); }); frames.add(id); return id; };
    window.cancelAnimationFrame = (id) => { frames.delete(id); noFrame(id); };
    const idle = window.requestIdleCallback.bind(window), noIdle = window.cancelIdleCallback.bind(window), idles = new Set();
    window.requestIdleCallback = (fn, o) => { const id = idle((d) => { idles.delete(id); fn(d); }, o); idles.add(id); return id; };
    window.cancelIdleCallback = (id) => { idles.delete(id); noIdle(id); };
    const ask = window.fetch.bind(window);
    const during = (work) => { busy++; return work.finally(() => { later(() => { busy--; }, 0); }); };
    // The answer comes in two parts, its start and its body.
    window.fetch = (...a) => during(ask(...a).then((r) => {
        for (const read of ['text', 'json', 'arrayBuffer', 'blob']) { const all = r[read].bind(r); r[read] = () => during(all()); }
        return r;
    }));

    const looks = () => {
        const main = document.getElementById('main-container'), ed = document.getElementById('editor');
        return main && ed ? [main.scrollTop, main.scrollHeight, ed.scrollLeft, ed.scrollWidth, ed.clientWidth, ed.clientHeight].join() : '';
    };
    window.__rest = (ms, soon) => new Promise((done) => {
        const end = performance.now() + ms;
        let was = null, still = 0, moved = performance.now();
        const look = () => {
            const now = performance.now(), due = soon ? Math.min(end, moved + soon) : end;
            if (now >= end) return done(false);
            const waiting = busy || frames.size || idles.size || [...timers.values()].some(t => t <= due)
                || document.getAnimations().some(a => a.playState === 'running' && a.effect && Number.isFinite(a.effect.getComputedTiming().endTime));
            const is = looks();
            if (was !== null && is !== was) moved = now;
            still = !waiting && is === was ? still + 1 : 0;
            was = is;
            if (still >= 2) return done(true);
            // A frame, but not only a frame: a page behind another draws none.
            let next = false; const go = () => { if (!next) { next = true; look(); } };
            frame(go); later(go, 50);
        };
        look();
    });
}
