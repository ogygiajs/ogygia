/**
 * A module's scopes (src/scopes.ts): what each name is declared by, through TypeScript's merges.
 */
import { describe, expect, test } from 'vitest';
import { moduleScopes, parseSync, type N } from '../src/index.ts';

const program = (source: string): N =>
	parseSync('a.ts', source, { lang: 'ts', sourceType: 'module' }).program;

/** The node that declares `name` at the top of `source`, by its type; null when none does. */
const owner = (source: string, name: string): string | null => {
	const { scope } = moduleScopes(program(source));
	return (scope.declarations.get(name) as N)?.type ?? null;
};

describe('a TypeScript merge keeps the value its name is', () => {
	test('a namespace never replaces the value it merges with, before or after it', () => {
		expect(owner('const STEPS = {};\nnamespace STEPS { export type X = 1; }', 'STEPS')).toBe(
			'VariableDeclaration'
		);
		expect(owner('namespace STEPS { export type X = 1; }\nconst STEPS = {};', 'STEPS')).toBe(
			'VariableDeclaration'
		);
		expect(owner('function f() {}\nnamespace f { export const x = 1; }', 'f')).toBe(
			'FunctionDeclaration'
		);
		expect(owner('class C {}\nnamespace C { export const x = 1; }', 'C')).toBe('ClassDeclaration');
		expect(owner('enum E { A }\nnamespace E { export const x = 1; }', 'E')).toBe(
			'TSEnumDeclaration'
		);
	});

	test('a namespace alone declares its name, and a dotted one its first', () => {
		expect(owner('namespace N { export const x = 1; }', 'N')).toBe('TSModuleDeclaration');
		expect(owner('namespace A.B { export const x = 1; }', 'A')).toBe('TSModuleDeclaration');
	});

	test('an interface or a type never replaces a value of its name', () => {
		expect(owner('const X = 1;\ninterface X { a: 1 }', 'X')).toBe('VariableDeclaration');
		expect(owner('interface X { a: 1 }\nconst X = 1;', 'X')).toBe('VariableDeclaration');
		expect(owner('const X = 1;\ntype X = 1;', 'X')).toBe('VariableDeclaration');
	});

	test('an enum and an import alias declare their names; declare global declares none', () => {
		expect(owner('enum E { A }', 'E')).toBe('TSEnumDeclaration');
		expect(owner('import X = N.Y;', 'X')).toBe('TSImportEqualsDeclaration');
		expect(owner('declare global { const x: 1; }', 'global')).toBe(null);
	});

	test('an enum in a function shadows the module const of its name', () => {
		const { map, scope } = moduleScopes(
			program('const E = 1;\nfunction f() { enum E { A } return E; }')
		);
		const fn = (scope.declarations.get('f') as N)!;
		expect((map.get(fn.body)!.declarations.get('E') as N)?.type).toBe('TSEnumDeclaration');
	});
});
