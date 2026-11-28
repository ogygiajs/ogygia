// THE ONE DOOR FOR APP CODE (KIT-PUBLIC-ENV): every import the runtime starts that can reach the app's
// code goes through `kit_env.app_code` (runtime/kit-env-first.ts), which holds it while the open page's
// `env.js` is on its way. An import outside it would run Kit's `$app/env/public` before the served env
// is in, for good. Each runtime file that starts an import is here, with the names of the loaders it
// keeps (`LOADERS`) or why it needs no door (`FREE`). By AST: an import is started inside the door (an
// argument of `app_code`) or where a named loader is made, and every use of a named loader is inside
// the door, or in the branch of a build that has none. A door called beside an import holds nothing.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { dedent } from '../src/contract/dedent.ts';

const RUNTIME = fileURLToPath(new URL('../src/runtime/', import.meta.url));
const STARTS: ReadonlySet<string> = new Set([
	'import_again',
	'import_file',
	'import_entry',
	'import_code'
]);

const LOADERS: Readonly<Record<string, readonly string[]>> = {
	'client-hooks.ts': ['loader'],
	'core.ts': ['import_core'],
	'island-warm.ts': [],
	'nav-handle.ts': ['load_refresh'],
	'router.ts': ['import_nav'],
	'wire-classes.ts': ['slot.load', 'load_class'],
	'wire-on-use.ts': ['import_codec']
};

const FREE: Readonly<Record<string, string>> = {
	'code-origins.ts': 'the import every computed URL ends at',
	'devalue-lane.ts': 'devalue, a library',
	'entry-locations.ts':
		'its callers hold it (core.ts load_island), and island code that calls it already runs',
	'import-again.ts': 'what the others load with',
	'interaction.ts': "the replay chunk, the runtime's own",
	'kit-env-first.ts': "env.js, or the reader that imports it: none of the app's code",
	'kit-env.ts': "the messages chunk, the runtime's own",
	'kit-page-thread.svelte.ts': "Kit's own page, whose env Kit loads: ogygia asks for none on it"
};

const is_door = (n: ts.Node): n is ts.CallExpression =>
	ts.isCallExpression(n) && n.expression.getText() === 'kit_env.app_code';

/** `n` is inside an argument of the door, or in the branch of a build that has none
 *  (`HAS & F_KIT_ENV ? … : n`), or in code only dev has (it prerenders nothing). */
function held(n: ts.Node): boolean {
	for (let child = n, at = n.parent; at; child = at, at = at.parent) {
		if (is_door(at)) return at.arguments.some((a) => a === child);
		if (ts.isCallExpression(at) && at.expression.getText() === '$dev') return true;
		if (
			ts.isIfStatement(at) &&
			at.thenStatement === child &&
			at.expression.getText().endsWith('&& import.meta.env.DEV')
		)
			return true;
		if (
			ts.isConditionalExpression(at) &&
			at.condition.getText() === 'HAS & F_KIT_ENV' &&
			at.whenFalse === child
		)
			return true;
	}
	return false;
}

/** Whether `n` is where one of `names` is made: its declaration, or an assignment to it. */
function makes(n: ts.Node, names: readonly string[]): boolean {
	for (let at: ts.Node | undefined = n; at; at = at.parent) {
		if (ts.isVariableDeclaration(at) && names.includes(at.name.getText())) return true;
		if (ts.isParameter(at) && names.includes(at.name.getText())) return true;
		if (
			ts.isBinaryExpression(at) &&
			at.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
			names.includes(at.left.getText())
		)
			return true;
	}
	return false;
}

/** The imports `text` starts, and which of them (or of `names`' uses) run outside the door. */
function read(file: string, text: string, names: readonly string[]) {
	const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
	const found = { starts: 0, outside: [] as string[] };
	const is_start = (n: ts.Node): boolean =>
		ts.isCallExpression(n) &&
		(n.expression.kind === ts.SyntaxKind.ImportKeyword ||
			(ts.isIdentifier(n.expression) && STARTS.has(n.expression.text)));
	const is_use = (n: ts.Node): boolean =>
		names.includes(n.getText()) &&
		!(ts.isPrefixUnaryExpression(n.parent) && n.parent.getText() === `!${n.getText()}`);
	const visit = (n: ts.Node): void => {
		const start = is_start(n);
		if (start) found.starts++;
		if ((start || is_use(n)) && !held(n) && !makes(n, names))
			found.outside.push(
				`${file}:${source.getLineAndCharacterOfPosition(n.getStart()).line + 1} ${n.getText()}`
			);
		ts.forEachChild(n, visit);
	};
	visit(source);
	return found;
}

it('every import the runtime starts is run inside the door, or is not app code', () => {
	const outside: string[] = [];
	const starting = new Set(Object.keys(LOADERS));
	for (const file of readdirSync(RUNTIME)) {
		if (!file.endsWith('.ts')) continue;
		const found = read(file, readFileSync(RUNTIME + file, 'utf8'), LOADERS[file] ?? []);
		if (found.starts > 0) starting.add(file);
		if (!(file in FREE)) outside.push(...found.outside);
	}
	expect(outside).toEqual([]);
	expect([...starting].toSorted()).toEqual(
		[...Object.keys(FREE), ...Object.keys(LOADERS)].toSorted()
	);
});

it('a door called beside an import, or an import in the wrong branch, is held by nothing', () => {
	const outside = (code: string) => read('x.ts', code, ['a']).outside.length;
	const make = "const a = import_again(() => import('./a.ts'));";
	expect(outside("kit_env.app_code(() => import('./a.ts'));")).toBe(0);
	expect(outside("(void kit_env.app_code(async () => 0), import('./a.ts'));")).toBe(1);
	expect(
		outside(dedent`
			${make}
			run(HAS & F_KIT_ENV ? () => kit_env.app_code(a) : a);
		`)
	).toBe(0);
	expect(
		outside(dedent`
			${make}
			run(HAS & F_KIT_ENV ? () => (void kit_env.app_code(async () => 0), a()) : a);
		`)
	).toBe(1);
	expect(outside("HAS & F_KIT_ENV ? import('./a.ts') : kit_env.app_code(load);")).toBe(1);
});
