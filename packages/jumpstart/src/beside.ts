const HINT_RE = /import\.meta|__dirname|__filename/;
const OWN = String.raw`__dirname|__filename|import\.meta\.dirname|import\.meta\.filename`;
const DECLARED_G = /\b(?:const|let|var)\s+([\w$]+)\s*=\s*([^;\n]*)/g;
const PLACE_RE = /import\.meta\.(?:url|dirname|filename)|__dirname|__filename/;
const CREATE_REQUIRE_RE = /\bcreateRequire\s*\(/;
const RELATIVE = String.raw`['"\`]\.\.?\/`;
const NOT_ABSOLUTE = String.raw`(?![a-zA-Z][\w+.-]*:|\/)`;
const URL_ARG = String.raw`(?:(['"])${NOT_ABSOLUTE}[^'"]*\1|\`${NOT_ABSOLUTE}[^\`]*\`|[\w$.]+)`;
const ALWAYS_RE = new RegExp(
	String.raw`import\.meta\.resolve\(\s*${RELATIVE}|\bcreateRequire\([^)]*\)\s*\(\s*${RELATIVE}`
);
const SPECIAL_G = /[$.]/g;

/** Does the module `code` read a path beside its own module: `new URL('./x', import.meta.url)`,
 *  `join(__dirname, name)`, its folder held in a variable and joined, a `createRequire` require of a
 *  relative path, `import.meta.resolve('./x')`? Comments are skipped. A bundled module that does
 *  looks in the bundle's folder instead of its package's. */
export function reads_beside(code: string): boolean {
	if (!HINT_RE.test(code)) return false;
	const plain = code_only(code);
	if (!HINT_RE.test(plain)) return false;
	if (ALWAYS_RE.test(plain)) return true;
	const places = [OWN];
	const requires: string[] = [];
	for (const [, name, value] of plain.matchAll(DECLARED_G)) {
		if (!PLACE_RE.test(value!)) continue;
		const escaped = name!.replace(SPECIAL_G, '\\$&');
		if (CREATE_REQUIRE_RE.test(value!)) requires.push(escaped);
		else places.push(escaped);
	}
	const place = `(?:${places.join('|')})`;
	const shapes = [
		String.raw`\b(?:join|resolve)\(\s*${place}\s*,`,
		String.raw`(?<![\w$.])${place}\s*\+\s*['"\`]`,
		String.raw`\$\{\s*${place}\s*\}`,
		String.raw`new\s+URL\(\s*${URL_ARG}\s*,\s*(?:import\.meta\.url|${place})\s*\)`
	];
	if (requires.length > 0)
		shapes.push(String.raw`(?<![\w$.])(?:${requires.join('|')})(?:\.resolve)?\(\s*${RELATIVE}`);
	return new RegExp(shapes.join('|')).test(plain);
}

/** `code` with its comments blanked out, its strings and templates kept. */
export function code_only(code: string): string {
	const kept: string[] = [];
	let from = 0;
	let at = 0;
	let quote = '';
	const braces: number[] = [];
	while (at < code.length) {
		const c = code[at]!;
		const next = code[at + 1];
		if (quote !== '') {
			at++;
			if (c === '\\') at++;
			else if (c === quote) quote = '';
			else if (quote === '`' && c === '$' && next === '{') {
				at++;
				braces.push(0);
				quote = '';
			}
			continue;
		}
		if (c === '/' && (next === '/' || next === '*')) {
			kept.push(code.slice(from, at), ' ');
			if (next === '/') {
				const end = code.indexOf('\n', at);
				at = end === -1 ? code.length : end;
			} else {
				const end = code.indexOf('*/', at + 2);
				at = end === -1 ? code.length : end + 2;
			}
			from = at;
			continue;
		}
		at++;
		if (c === '"' || c === "'" || c === '`') quote = c;
		else if (braces.length > 0 && c === '{') braces[braces.length - 1]!++;
		else if (braces.length > 0 && c === '}') {
			if (braces[braces.length - 1] === 0) {
				braces.pop();
				quote = '`';
			} else braces[braces.length - 1]!--;
		}
	}
	kept.push(code.slice(from));
	return kept.join('');
}
