import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, test } from 'vitest';

const DIR = fileURLToPath(new URL('./types/', import.meta.url));
const MACROS = fileURLToPath(new URL('../../../internal/macros/macros.d.ts', import.meta.url));

function options(extra: ts.CompilerOptions = {}): ts.CompilerOptions {
	const file = fileURLToPath(new URL('./tsconfig.json', import.meta.url));
	const cfg = ts.readConfigFile(file, (f) => ts.sys.readFile(f));
	const parsed = ts.parseJsonConfigFileContent(cfg.config, ts.sys, path.dirname(file));
	return { ...parsed.options, noEmit: true, ...extra };
}

/** The diagnostics of `root`, with `replace` serving its text. */
function diagnostics(
	root: string,
	replace: string | null,
	extra: ts.CompilerOptions = {}
): ts.Diagnostic[] {
	const opts = options(extra);
	const host = ts.createCompilerHost(opts);
	const read = host.readFile.bind(host);
	host.readFile = (f) =>
		replace !== null && path.resolve(f) === path.resolve(root) ? replace : read(f);
	const get = host.getSourceFile.bind(host);
	host.getSourceFile = (f, lang, onError, fresh) =>
		replace !== null && path.resolve(f) === path.resolve(root)
			? ts.createSourceFile(f, replace, lang)
			: get(f, lang, onError, fresh);
	const program = ts.createProgram([root, MACROS], opts, host);
	return ts
		.getPreEmitDiagnostics(program)
		.filter((d) => d.file && path.resolve(d.file.fileName) === path.resolve(root));
}

function line_of(d: ts.Diagnostic): number {
	return d.file!.getLineAndCharacterOfPosition(d.start!).line + 1;
}

describe('the type harness (the spec’s examples against the package’s types)', () => {
	const app = path.join(DIR, 'app.ts');
	const text = readFileSync(app, 'utf8');

	test('every example of the spec compiles against the public types', () => {
		const ds = diagnostics(app, null);
		expect(
			ds.map(
				(d) => `${line_of(d)} TS${d.code} ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`
			)
		).toEqual([]);
	}, 120_000);

	test('each misuse of §4.1’s table fails with the code it names', () => {
		const expected: { line: number; code: number }[] = [];
		const stripped = text
			.split('\n')
			.map((l, i) => {
				const m = /\/\/ @ts-expect-error TS(\d+)/.exec(l);
				if (!m) return l;
				expected.push({ line: i + 2, code: Number(m[1]) });
				return l.replace(/\/\/ @ts-expect-error.*/, '// misuse');
			})
			.join('\n');
		expect(expected.length).toBe(16);
		const ds = diagnostics(app, stripped);
		const got = expected.map((e) => ({
			line: e.line,
			code: ds.find((d) => line_of(d) === e.line)?.code ?? null
		}));
		expect(got).toEqual(expected);
	}, 120_000);

	test('a read member left unused is TS6133 under noUnusedLocals', () => {
		const unused = path.join(DIR, 'unused.ts');
		const ds = diagnostics(unused, null, { noUnusedLocals: true });
		expect(ds.map((d) => d.code)).toEqual([6133]);
	}, 120_000);
});
