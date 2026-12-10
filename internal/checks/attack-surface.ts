/**
 * THE ATTACK-SURFACE MAP, made from the code: every place in a package's `src/` that reads what a
 * request carries, decodes text it was handed, writes HTML into a page, handles a secret or a key,
 * or names a route ogygia answers. `internal/notes/ATTACK-SURFACE.md` is its output; the test beside
 * this file fails when the code and the map differ, so a new sink, decoder, request read or secret
 * use shows up in the pull request's diff of the map, where a reviewer sees it.
 *
 *   node internal/checks/attack-surface.ts           writes the map
 *   node internal/checks/attack-surface.ts --check   exits 1 when the map is out of date
 *
 * An entry is a file, the function it sits in, and what it does there, with a count (no line
 * numbers, so an unrelated edit above it does not move the map).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { cited_names } from './invariants.ts';

export type Kind = 'request' | 'decode' | 'html' | 'secret' | 'route';

/** What each kind means, as the map's section headings say it. */
export const KINDS: Record<Kind, string> = {
	request: 'Request inputs: headers, query, cookies and bodies read from a request',
	decode: 'Decoders: text turned into values (JSON, devalue, base64, URI escapes)',
	html: 'HTML sinks: markup written into a page as markup',
	secret: 'Secrets and keys: environment secrets, MACs, key derivation, signatures',
	route: 'Routes: paths ogygia answers on its own'
};

/** Each kind's patterns, and the name an entry gets from a match. */
const PATTERNS: Record<Kind, Array<[RegExp, (m: RegExpExecArray) => string]>> = {
	request: [
		[/\bheaders\.get\(\s*(['"`][^'"`]*['"`]|[\w.]+)/g, (m) => `headers.get(${m[1]})`],
		[
			/\bsearchParams\.(?:get|getAll|has)\(\s*(['"`][^'"`]*['"`]|[\w.]+)/g,
			(m) => `searchParams(${m[1]})`
		],
		[/\bcookies\.get\(\s*(['"`][^'"`]*['"`]|[\w.]+)/g, (m) => `cookies.get(${m[1]})`],
		[/\brequest\.(json|text|arrayBuffer|formData|blob)\(/g, (m) => `request.${m[1]}()`]
	],
	decode: [
		[/\bJSON\.parse\(/g, () => 'JSON.parse'],
		[/\bunflatten\(/g, () => 'devalue unflatten'],
		[/\bparse\([^()]*,\s*\(?[\w.]*revivers/gi, () => 'devalue parse'],
		[/\batob\(/g, () => 'atob'],
		[/\bBuffer\.from\([^)]*['"]base64(url)?['"]\)/g, (m) => `Buffer.from base64${m[1] ?? ''}`],
		[/\bdecodeURIComponent\(/g, () => 'decodeURIComponent']
	],
	html: [
		[/\.(innerHTML|outerHTML)\s*=(?!=)/g, (m) => `${m[1]} =`],
		[
			/\b(insertAdjacentHTML|createContextualFragment|setHTMLUnsafe|parseHTMLUnsafe)\(/g,
			(m) => m[1]!
		],
		[/\bdocument\.write(ln)?\(/g, (m) => `document.write${m[1] ?? ''}`],
		[/\bnew DOMParser\(/g, () => 'DOMParser'],
		[/\{@html\b/g, () => '{@html}']
	],
	secret: [
		[/\b(?:process\.)?env\.([A-Z0-9_]*(?:SECRET|KEY|TOKEN)[A-Z0-9_]*)/g, (m) => `env ${m[1]}`],
		[
			/\b(createHmac|hkdfSync|hkdf|timingSafeEqual|createPrivateKey|createPublicKey|generateKeyPairSync)\(/g,
			(m) => m[1]!
		],
		[/(?<!function\s+)\bsign_headers\(/g, () => 'sign_headers (a signed request)'],
		[/\bcrypto\.subtle\.(sign|verify|importKey|deriveKey|deriveBits)\(/g, (m) => `subtle.${m[1]}`]
	],
	route: [[/['"`](\/(?:og\/|__ogygia)[A-Za-z0-9_/.-]*)['"`]/g, (m) => m[1]!]]
};

const DEVALUE_PARSE = 'devalue parse';

const DOLLAR_G = /\$/g;
const escape_name = (name: string): string => name.replace(DOLLAR_G, '\\$');

/** The calls of devalue's `parse` a file's own imports name: `parse` (or its local name) from a
 *  value import of devalue, and `<ns>.parse` from a namespace import. A type import names none. */
function devalue_parse_calls(text: string): RegExp[] {
	const calls: RegExp[] = [];
	for (const m of text.matchAll(/\bimport\s*\{([^}]*)\}\s*from\s*['"]devalue['"]/g))
		for (const spec of m[1]!.split(',')) {
			const named = /^\s*parse(?:\s+as\s+([\w$]+))?\s*$/.exec(spec);
			if (named) calls.push(new RegExp(`(?<![.\\w$])${escape_name(named[1] ?? 'parse')}\\(`, 'g'));
		}
	for (const m of text.matchAll(/\bimport\s*\*\s*as\s+([\w$]+)\s+from\s*['"]devalue['"]/g))
		calls.push(new RegExp(`(?<![.\\w$])${escape_name(m[1]!)}\\.parse\\(`, 'g'));
	return calls;
}

/** A line that starts a named function, method or const: the name later lines sit in. */
const OWNER =
	/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([\w$]+)|^\s*(?:export\s+)?(?:const|let)\s+([\w$]+)\s*[=:]|^\s*(?:(?:public|private|protected|static|readonly|async|override|get|set)\s+)*(#?[\w$]+)\s*(?:<[^>]*>)?\([^;]*\)\s*(?::[^{;]+)?\{\s*$/;
const NOT_OWNER = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'function']);

export interface Entry {
	kind: Kind;
	file: string;
	where: string;
	what: string;
	count: number;
	/** The INVARIANTS.md sections the function's doc cites (`INVARIANTS · NAME`), which say why
	 *  what it does is safe; empty when it cites none. */
	covered: string;
}

const DOC_LINE = /^\s*(?:\/\*\*|\*\/|\*|\/\/)/;

/** The INVARIANTS.md sections a doc comment cites, read as the citation check reads them. */
function cites_of(doc: string): string {
	return [...new Set(cited_names(doc).map((c) => c.name))].join(', ');
}

const SCRIPT_OPEN_RE = /<script\b/;
const SCRIPT_CLOSE_RE = /<\/script>/;
const REGEX_AFTER = /[(,=:[!&|?{};+\-*%~^]$|\b(?:return|typeof|case|of|in)$|^$/;
const TEMPLATE_TEXT = -1;
const WS_RE = /\s/;
const TAIL = 8;

class CodeReader {
	#stack: number[] = [];

	outside(line: string): string {
		const out: string[] = [];
		const before: string[] = [];
		for (let i = 0; i < line.length; i++) {
			const c = line[i]!;
			const top = this.#stack.at(-1);
			if (top === TEMPLATE_TEXT) {
				if (c === '\\') i++;
				else if (c === '`') this.#stack.pop();
				else if (c === '$' && line[i + 1] === '{') {
					this.#stack.push(0);
					i++;
				}
				continue;
			}
			if (c === '/' && line[i + 1] === '/') break;
			if (c === '/' && line[i + 1] === '*') {
				const end = line.indexOf('*/', i + 2);
				if (end === -1) break;
				i = end + 1;
				continue;
			}
			if (c === '`') {
				this.#stack.push(TEMPLATE_TEXT);
				continue;
			}
			if (c === '"' || c === "'" || (c === '/' && REGEX_AFTER.test(tail_of(before)))) {
				let in_class = false;
				for (i++; i < line.length; i++) {
					const d = line[i]!;
					if (d === '\\') i++;
					else if (c === '/' && d === '[') in_class = true;
					else if (c === '/' && d === ']') in_class = false;
					else if (d === c && !in_class) break;
				}
				before.push(' ', 'x');
				continue;
			}
			before.push(c);
			if (top === undefined) out.push(c);
			else if (c === '{') this.#stack[this.#stack.length - 1] = top + 1;
			else if (c === '}') {
				if (top === 0) this.#stack.pop();
				else this.#stack[this.#stack.length - 1] = top - 1;
			}
		}
		return out.join('');
	}
}

function tail_of(chars: readonly string[]): string {
	let end = chars.length;
	while (end > 0 && WS_RE.test(chars[end - 1]!)) end--;
	return chars.slice(Math.max(0, end - TAIL), end).join('');
}

/** Every entry in one file's text. */
export function scan_file(file: string, text: string): Entry[] {
	const found = new Map<string, Entry>();
	// (the module-level function or const above, or the method in a class body, until the depth
	// goes back to 0: a local inside it is not an owner)
	let owner = '(module)';
	let covered = '';
	let doc: string[] = [];
	let depth = 0;
	let parens = 0;
	// (a Svelte component's markup comment, `<!-- @component … -->`, holds usage samples, not code)
	const svelte = file.endsWith('.svelte');
	let in_markup_comment = false;
	let in_script = false;
	const devalue_calls = devalue_parse_calls(text);
	const reader = new CodeReader();
	const add = (kind: Kind, what: string) => {
		const key = `${kind}\0${owner}\0${what}`;
		const e = found.get(key);
		if (e) e.count++;
		else found.set(key, { kind, file, where: owner, what, count: 1, covered });
	};
	for (const line of text.split('\n')) {
		if (DOC_LINE.test(line)) doc.push(line);
		let code = line.replace(/^\s*(\/\/|\*|\/\*).*$/, '');
		if (svelte) {
			if (!in_markup_comment && /^\s*<!--/.test(code)) {
				in_markup_comment = true;
				code = code.slice(code.indexOf('<!--') + 4);
			}
			if (in_markup_comment) {
				const end = code.indexOf('-->');
				in_markup_comment = end === -1;
				code = end === -1 ? '' : code.slice(end + 3);
			}
		}
		const m = OWNER.exec(code);
		const name = m && (m[1] ?? m[2] ?? m[3]);
		if (name && !NOT_OWNER.has(name) && (depth === 0 || (depth === 1 && !m![2]))) {
			owner = name;
			covered = cites_of(doc.join('\n'));
		}
		if (!DOC_LINE.test(line)) doc = [];
		let imported_parse = false;
		for (const re of devalue_calls) {
			re.lastIndex = 0;
			for (let hit = re.exec(code); hit; hit = re.exec(code)) {
				imported_parse = true;
				add('decode', DEVALUE_PARSE);
			}
		}
		for (const kind of Object.keys(PATTERNS) as Kind[]) {
			for (const [re, what_of] of PATTERNS[kind]) {
				re.lastIndex = 0;
				for (let hit = re.exec(code); hit; hit = re.exec(code)) {
					const what = what_of(hit);
					if (!(imported_parse && what === DEVALUE_PARSE)) add(kind, what);
				}
			}
		}
		if (svelte && SCRIPT_CLOSE_RE.test(code)) in_script = false;
		for (const ch of !svelte || in_script ? reader.outside(code) : code) {
			depth += ch === '{' ? 1 : ch === '}' ? -1 : 0;
			parens += ch === '(' ? 1 : ch === ')' ? -1 : 0;
		}
		if (svelte && SCRIPT_OPEN_RE.test(code) && !SCRIPT_CLOSE_RE.test(code)) in_script = true;
		if (depth <= 0 && parens <= 0) {
			owner = '(module)';
			covered = '';
		}
	}
	return [...found.values()];
}

/** The map, as markdown. */
export function render(entries: Entry[]): string {
	const out = [
		'# Attack surface',
		'',
		'Generated by `node internal/checks/attack-surface.ts` from every package `src/` file. Do not',
		'edit by hand: run it, and review what changed. A new entry is a new place an attacker can reach;',
		'its pull request says why it is safe (or which INVARIANTS.md section covers it). An entry whose',
		'function cites an INVARIANTS.md section in its doc names that section beside the function.',
		''
	];
	for (const kind of Object.keys(KINDS) as Kind[]) {
		const rows = entries
			.filter((e) => e.kind === kind)
			.sort(
				(a, b) =>
					a.file.localeCompare(b.file) ||
					a.where.localeCompare(b.where) ||
					a.what.localeCompare(b.what)
			);
		out.push(`## ${KINDS[kind]}`, '', `${rows.length} entries.`, '');
		if (!rows.length) continue;
		out.push('| file | in | what | n |', '| --- | --- | --- | --- |');
		for (const r of rows) {
			const why = r.covered ? ` (INVARIANTS · ${r.covered})` : '';
			out.push(
				`| \`${r.file}\` | \`${r.where}\`${why} | \`${r.what.replaceAll('|', '\\|')}\` | ${r.count} |`
			);
		}
		out.push('');
	}
	return out.join('\n');
}

const ROOT = path.resolve(import.meta.dirname, '../..');
export const MAP_FILE = 'internal/notes/ATTACK-SURFACE.md';

/** The map the code makes now. */
export function current_map(root = ROOT): string {
	const files = execFileSync('git', ['ls-files', ':(glob)packages/*/src/**'], {
		cwd: root,
		encoding: 'utf8'
	})
		.split('\n')
		.filter((f) => /\.(ts|js|svelte)$/.test(f) && !f.endsWith('.d.ts'));
	return render(files.flatMap((f) => scan_file(f, readFileSync(path.join(root, f), 'utf8'))));
}

if (import.meta.main) {
	const map = current_map();
	const file = path.join(ROOT, MAP_FILE);
	if (process.argv.includes('--check')) {
		if (readFileSync(file, 'utf8') !== map) {
			console.error(
				`${MAP_FILE} is out of date: run node internal/checks/attack-surface.ts and review the diff.`
			);
			process.exit(1);
		}
	} else writeFileSync(file, map);
}
