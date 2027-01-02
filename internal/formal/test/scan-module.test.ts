import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dedent } from '../../../packages/core/src/contract/dedent.ts';
import { run_check } from '../src/checker.ts';
import { definitions, scan_module } from '../src/run.ts';
import { MODULES as COMMITTED } from './run-support.ts';

const RUNS = 6000;

/** Lines the scan reads, each beside one it only looks like. `$` is a number no other piece has. */
const PLAIN = [
	'\\* (* opens no block',
	'\\* *) closes none',
	'\\* say " once',
	'\\* ====',
	'\\* ---- MODULE M$ ----',
	'N$ == 1 \\* (*',
	'N$ == 1\t\\* *)',
	'S$ == "(*"',
	'S$ == "*)"',
	'S$ == "===="',
	'S$ == "---- MODULE M ----"',
	'N$ == LET a == 1 IN a',
	'N$ == LET a == LET b == 1 IN b IN a',
	dedent`
		N$ ==
		    LET a == 1
		        b == 2
		    IN a
	`,
	'N$(F(_), v) == F(v)',
	'f$[a \\in {1, 2}] == a',
	'ASSUME TRUE',
	'LOCAL N$ == x',
	''
];

/** Pieces the scan refuses, or may refuse for what is put beside them. */
const ODD = [
	'(* a',
	'*)',
	'(*)',
	'(**)',
	'(* a *)',
	'(* a (* b *) c *)',
	dedent`
		(* a
		(* b
		*) c
		*)
	`,
	'N$ == 1 (* a *)',
	'N$ == 1 (* a\n*)',
	'(* a\n*)  ',
	'(* say " once *)',
	'N$ == {1} \\\\* (*',
	'N$ == {1} \\\\* {2} (*',
	'N$ == {1} \\\\* (*\n    {2}',
	'N$ == {1} \\\\* a\n    {2}',
	'N$ == x /\\* (*',
	'S$ == "a\\\n(*"',
	'S$ == "\\"(*"',
	'S$ == "\\\\"',
	'S$ == "a\r\n(*"',
	'S$ == "open',
	'"',
	'====',
	dedent`
		---- MODULE M$ ----
		One == 1
		====
	`,
	'---- MODULE M$ ----',
	'N$ == [LET |-> 1]',
	'  N$ == [IN |-> 1]',
	'  N$ == [IN |-> 1] .\n    IN',
	'N$ == LET a == 1.5IN a',
	'N$ == LET',
	'IN 1',
	'f$[a \\in {"]"}] == a',
	'f$[a \\in {"] =="}] == a',
	'N$ == 1 N$ == 2',
	'a \\oplus b == a',
	'N$\n== 1',
	'THEOREM TRUE',
	'N$ == 1 COROLLARY TRUE'
];

/** `Probe`, as a definition of the module, as one the checker reads somewhere else, or as none. */
const PROBES = [
	'Probe == x = 0',
	'Probe == x = 0',
	'LOCAL Probe == x = 0',
	'  Probe == x = 0',
	'\tProbe == x = 0',
	'N$ == 1 Probe == x = 0',
	'Probe\n== x = 0',
	'Probe (* a\n*) == x = 0',
	'N$ == 1 (* a\n*)Probe == x = 0',
	'(* a *)Probe == x = 0',
	dedent`
		(* a
		Probe == x = 0
		*)
	`,
	'\\* Probe == x = 0',
	'N$ == 1 \\* Probe == x = 0',
	'S$ == "Probe == x = 0"',
	'S$ == "\\" \\* \\\nProbe == x = 0 \\* "',
	dedent`
		S$ == "a\\
		(*"
		Probe == x = 0
	`,
	dedent`
		N$ == {1} \\\\* (*
		    {2}
		Probe == x = 0
	`,
	'N$ == LET a == 1.5IN a\n  Probe == x = 0',
	'N$ == LET Probe == x = 0 IN Probe',
	dedent`
		N$ ==
		    LET a == 1
		        Probe == x = 0
		    IN Probe
	`,
	dedent`
		N$ == LET
		Probe == x = 0
		IN Probe
	`,
	dedent`
		N$ == LET a == 1
		Probe == x = 0
		IN Probe
	`,
	dedent`
		N$ == [LET |-> 1]
		  Probe == x = 0
		  N$ == [IN |-> 1]
	`,
	dedent`
		N$ == LET a == 1.5IN a
		  Probe == x = 0
		  N$ == [IN |-> 1]
	`,
	'THEOREM Probe == TRUE',
	'COROLLARY Probe == TRUE',
	''
];

/** Numbers in [0, 1), the same for the same seed (mulberry32). */
function random_from(seed: number): () => number {
	let a = seed;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Whether the checker reads a definition of `Probe` in `text`, or null where it cannot read the
 *  module at all. */
function checker_reads_probe(text: string): boolean | null {
	const config = dedent`
		SPECIFICATION Spec
		INVARIANT Probe
		CHECK_DEADLOCK FALSE
	`;
	try {
		return run_check('R', { R: text }, config).result.status === 'ok';
	} catch (e) {
		return /invariant Probe .*\s*is not defined/.test(String(e)) ? false : null;
	}
}

/** A module with `Probe` somewhere in it, or nowhere, among up to eight pieces. Half are of plain
 *  lines only, for one odd piece has most modules refused. */
function random_module(random: () => number): string {
	let count = 0;
	const one = (of: readonly string[]) =>
		of[Math.floor(random() * of.length)]!.replace(/\$/g, () => String(count++));
	const wild = random() < 0.5;
	const join = () => {
		const at = wild ? random() : 0;
		return at < 0.8 ? '\n' : at < 0.9 ? ' ' : '';
	};
	const pieces = (most: number) =>
		Array.from({ length: Math.floor(random() * (most + 1)) }, () =>
			one(wild && random() < 0.4 ? ODD : PLAIN)
		);
	const around = (words: string) => (wild && random() < 0.05 ? [words] : []);
	const text = [
		...around(random() < 0.5 ? 'Words before.' : 'Words (* never closed'),
		'---- MODULE R ----',
		'VARIABLE x',
		'Init == x = 0',
		"Spec == Init /\\ [][x' = x]_x",
		...pieces(4),
		one(PROBES),
		...pieces(4),
		'====',
		...around(random() < 0.5 ? 'Words after.' : 'Words (* never closed')
	].reduce((text, piece) => text + join() + piece);
	const odd = wild ? random() : 1;
	if (odd < 0.03) return text.replace(/\n/g, '\r\n');
	if (odd < 0.06) return text.replace(/\n/g, (at) => (random() < 0.2 ? '\f' : at));
	if (odd < 0.09) return `\uFEFF${text}`;
	return text;
}

describe('the scan of a module', () => {
	it('reads every committed module', () => {
		const refused = Object.entries(COMMITTED).flatMap(([name, text]) => {
			const scanned = scan_module(text);
			return scanned.ok ? [] : [`${name}: ${scanned.reason}`];
		});
		assert.deepEqual(refused, []);
		assert.ok(Object.keys(COMMITTED).length > 100);
	});

	it('finds a definition in a module it reads exactly where the checker does', () => {
		const random = random_from(2378);
		const mismatches: string[] = [];
		const seen = { read: 0, unread: 0, refused_though_read: 0 };
		for (let i = 0; i < RUNS; i++) {
			const text = random_module(random);
			const reads = checker_reads_probe(text);
			if (reads === null) continue;
			const scanned = scan_module(text);
			if (!scanned.ok) {
				if (reads) seen.refused_though_read++;
				continue;
			}
			seen[reads ? 'read' : 'unread']++;
			if (definitions(scanned.code).has('Probe') !== reads)
				mismatches.push(`the checker ${reads ? 'reads' : 'does not read'} Probe:\n${text}`);
		}
		assert.deepEqual(mismatches, []);
		assert.ok(
			seen.read > 300 && seen.unread > 300 && seen.refused_though_read > 300,
			JSON.stringify(seen)
		);
	});

	it('keeps strings in the code, empties them in the plain text, and drops comments from both', () => {
		const scanned = scan_module(dedent`
			---- MODULE R ----
			A == "a (* b" \\* "c"
			\\* § any words
			B == {1} \\\\ {2}
			====
		`);
		assert.ok(scanned.ok);
		assert.deepEqual(scanned.code.split('\n'), ['A == "a (* b" ', '', 'B == {1} \\\\ {2}']);
		assert.deepEqual(scanned.plain.split('\n'), ['A == "" ', '', 'B == {1} \\\\ {2}']);
	});
});

describe('what the scan refuses', () => {
	const WHOLE = (body: string) =>
		`${dedent`
			---- MODULE R ----
			${body}
			====
		`}\n`;

	for (const [what, text, reason] of [
		['a carriage return', WHOLE('A == 1\r'), /^line 2: .*U\+000D/],
		['a form feed', WHOLE('A == 1\f'), /^line 2: .*U\+000C/],
		['a vertical tab', WHOLE('A == 1\v'), /^line 2: .*U\+000B/],
		['a line separator in a comment', WHOLE('\\* a\u2028A == 1'), /^line 2: .*U\+2028/],
		['a byte order mark', `\uFEFF${WHOLE('A == 1')}`, /^line 1: .*U\+FEFF/],
		['words before the header', `Words.\n${WHOLE('A == 1')}`, /^line 1: .*header/],
		[
			'a header with no space',
			dedent`
				----MODULE R----
				A == 1
				====
			`,
			/^line 1: .*header/
		],
		['words after the end', `${WHOLE('A == 1')}Words.`, /^line 4: .*end/],
		['a module with no end', '---- MODULE R ----\nA == 1', /^line 2: .*end/],
		['an empty text', '', /^line 1: .*header/],
		['a header alone', '---- MODULE R ----', /^line 1: .*end/],
		['an escape in a string', WHOLE('A == "a\\"'), /^line 2: .*string/],
		['a string over two lines', WHOLE('A == "a\nb"'), /^line 2: .*string/],
		['a string of other letters', WHOLE('A == "é"'), /^line 2: .*string/],
		['code of other letters', WHOLE('A ≜ 1'), /^line 2: .*ASCII/],
		['a block comment', WHOLE('A == 1 (* a *)'), /^line 2: .*block comment/],
		['the end of a block comment', WHOLE('A == 1 *)'), /^line 2: .*block comment/],
		['a comment right after code', WHOLE('A == {1} \\\\* a'), /^line 2: .*comment/],
		['a comment right after a slash', WHOLE('A == 1 /\\* a'), /^line 2: .*comment/],
		['a module in it', WHOLE(WHOLE('A == 1').trim()), /^line 2: .*----/],
		['an end in it', WHOLE('====\nA == 1'), /^line 2: .*====/],
		['an indented definition', WHOLE('A == 1\n  B == 2'), /^line 3: .*==/],
		['a second definition on a line', WHOLE('A == 1 B == 2'), /^line 2: .*==/],
		['a head over two lines', WHOLE('A\n== 1'), /^line 3: .*==/],
		['a head with a string in it', WHOLE('f[a \\in {"]"}] == a'), /^line 2: .*==/],
		['a theorem with a name', WHOLE('THEOREM T == TRUE'), /^line 2: .*==/],
		['an indented declaration', WHOLE('A == 1\n  VARIABLE y'), /^line 3: VARIABLE/],
		['a corollary after a definition', WHOLE('A == 1 COROLLARY K'), /^line 2: COROLLARY/],
		['LET as a field', WHOLE('A == [LET |-> 1]'), /^line 2: LET .*field/],
		['IN as a field, on a line of its own', WHOLE('A == r .\n  IN'), /^line 3: IN .*field/],
		['IN with no LET', WHOLE('A == 1\nIN 2'), /^line 3: IN/],
		['LET with no IN', WHOLE('A == LET b == 1'), /^line 2: LET/],
		['LET with no IN before a definition', WHOLE('A == LET b == 1\nB == 1 IN 1'), /^line 3: /],
		[
			'a LET definition at the start of a line',
			WHOLE(dedent`
				A == LET
				b == 1
				IN b
			`),
			/^line 3: /
		],
		[
			'a declaration in a LET',
			WHOLE(dedent`
				A == LET
				RECURSIVE f(_)
				 f(n) == n IN 1
			`),
			/^line 3: /
		],
		['INSTANCE at the start of a line after ==', WHOLE('P ==\nINSTANCE Q'), /^line 3: INSTANCE/],
		['INSTANCE after a definition', WHOLE('A == 1 INSTANCE Q'), /^line 2: INSTANCE/]
	] as const)
		it(what, () => {
			const scanned = scan_module(text);
			assert.match(scanned.ok ? 'not refused' : scanned.reason, reason);
		});
});
