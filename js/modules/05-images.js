// TypoZen module: 05-images.js
// Classic script; shares page globals. Load order: js/modules/load-order.json.
//
// Pictures: loading them, and what is shown when one is missing.

        // Images whose bytes the host has handed back, keyed by the authored relative path.
        const _tzImageData = {};

        /**
         * An image failed to load from the mapped document folder. Ask the host for the
         * file's bytes and swap them in as a data: URI. This is the reliable path: no
         * virtual host, no cross-origin rules, no dependence on where the file lives.
         */
        function tzImageFallback(img) {
            try {
                if (!img || img.getAttribute('data-fallback') === 'done') return;
                img.setAttribute('data-fallback', 'done');
                const rel = img.getAttribute('data-src');
                if (!rel) return;
                if (_tzImageData[rel]) { img.src = _tzImageData[rel]; return; }
                // Already asked by tzRequestPendingImages, or the host has said there is no
                // such picture: asking again only repeats the question.
                if (_tzImageAsked[rel] || _tzImageMissing[rel]) return;
                _tzImageAsked[rel] = true;
                postMsg('image_data_req:' + rel);
            } catch (e) {}
        }

        // Paths the host has answered "no such picture" for (image_missing:). Not asked for
        // again until the next document load -- the picture may have been added by then.
        // Without this a missing picture was requested twice per render: once up front and
        // once more by the rescan, which could not tell "missing" from "reply lost".
        const _tzImageMissing = {};

        /** The host could not serve rel: stop waiting for it and stop asking. */
        function tzImageMissing(rel) {
            if (!rel) return;
            _tzImageMissing[rel] = true;
            delete _tzImageAsked[rel];
            try {
                const all = document.querySelectorAll('img[data-pending]');
                for (let i = 0; i < all.length; i++) {
                    if (all[i].getAttribute('data-src') === rel) all[i].removeAttribute('data-pending');
                }
            } catch (e) {}
        }

        /** A new document: anything it lacks gets one fresh request. */
        function tzForgetMissingImages() {
            try { for (const k in _tzImageMissing) delete _tzImageMissing[k]; } catch (e) {}
        }

        /** Apply bytes the host returned to every image referencing that path. */
        function tzApplyImageData(rel, dataUri) {
            if (!rel || !dataUri) return;
            _tzImageData[rel] = dataUri;
            try {
                const all = document.querySelectorAll('#editor img');
                for (let i = 0; i < all.length; i++) {
                    if (all[i].getAttribute('data-src') === rel) {
                        all[i].src = dataUri;
                        all[i].removeAttribute('data-pending');
                        delete _tzImageAsked[rel];
                    }
                }
            } catch (e) {}
        }

        // Requests currently in flight. Entries are cleared when the bytes arrive (or the
        // request times out), so a path is never permanently marked "asked" — that left an
        // image stuck as a placeholder forever if a reply was ever missed.
        const _tzImageAsked = {};

        /** Re-scan shortly after a load, in case a reply was missed or arrived early. */
        function tzScheduleImageRescan() {
            setTimeout(function () {
                try {
                    const stuck = editor ? editor.querySelectorAll('img[data-pending]') : [];
                    for (let i = 0; i < stuck.length; i++) {
                        const rel = stuck[i].getAttribute('data-src');
                        if (rel) delete _tzImageAsked[rel];   // allow a retry
                    }
                    if (stuck.length) tzRequestPendingImages(editor);
                } catch (e) {}
            }, 400);
        }

        /**
         * Ask the host for any relative image we have not fetched yet. Called right after
         * a render rather than waiting for an onerror: the docfolder request hangs instead
         * of failing, so error-driven loading cost ~5 seconds per image.
         */
        function tzRequestPendingImages(root) {
            try {
                const scope = root && root.querySelectorAll ? root : editor;
                if (!scope) return;
                const pending = scope.querySelectorAll('img[data-pending]');
                for (let i = 0; i < pending.length; i++) {
                    const rel = pending[i].getAttribute('data-src');
                    if (!rel) continue;
                    if (_tzImageData[rel]) {
                        pending[i].src = _tzImageData[rel];
                        pending[i].removeAttribute('data-pending');
                        continue;
                    }
                    if (_tzImageMissing[rel]) { pending[i].removeAttribute('data-pending'); continue; }
                    if (_tzImageAsked[rel]) continue;
                    _tzImageAsked[rel] = true;
                    postMsg('image_data_req:' + rel);
                }
            } catch (e) {}
        }
