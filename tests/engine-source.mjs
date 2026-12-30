/** The project's folder, and the page's modules in the order the page loads them. */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

export const appDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export function engineModuleNames() {
    const names = JSON.parse(fs.readFileSync(path.join(appDir, 'js', 'modules', 'load-order.json'), 'utf8')).modules;
    if (!names || !names.length) throw new Error('js/modules/load-order.json has no modules list');
    return names;
}
