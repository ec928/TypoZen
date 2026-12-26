/** Which function a line of the page's or the shell's code begins: one-path-selftest and reuse-review. */
const FUNCTION_LINE = [
    /^\s*(?:async\s+)?function\s*\*?\s*([\w$]+)/,
    /^\s*(?:window\.|const |let |var )([\w$]+)\s*=\s*(?:async\s*)?(?:function|\([^)]*\)\s*=>|\w+\s*=>)/,
    /^ {4,8}(?:(?:public|private|internal|protected|static|async|override|virtual|sealed|extern|unsafe)\s+)+[^=;(]*?\b(\w+)\s*\(/,
    /^\s{4,16}(?:async\s+)?([\w$]+)\s*\([^)]*\)\s*\{\s*$/,
];
export function functionStarting(line) {
    for (const re of FUNCTION_LINE) {
        const m = re.exec(line);
        if (m && !/^(?:if|for|while|switch|catch|using|lock|foreach|function)$/.test(m[1])) return m[1];
    }
    return '';
}
