/**
 * The one fingerprint of a set of files: "did this pass already?" (run-gate, edit-fuzz-all, app-chaos-fuzz). Not a suite.
 * Line ends do not count: git may change them. A file with a zero byte in it (the exe, a font) is taken as it is.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** `files` are relative to the project folder. One that is gone counts as gone. */
export function hashOf(files) {
    const hash = crypto.createHash('sha256');
    for (const f of files.slice().sort()) {
        const file = path.join(root, f), bytes = fs.existsSync(file) ? fs.readFileSync(file) : Buffer.from('gone');
        hash.update(f + '\n').update(bytes.includes(0) ? bytes : bytes.toString('utf8').replace(/\r\n/g, '\n'));
    }
    return hash.digest('hex');
}
