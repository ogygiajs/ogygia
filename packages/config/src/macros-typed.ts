import { readFileSync } from 'node:fs';
import ts from 'typescript';

/** The members of every `ImportMetaOg` interface in the ambient types file `file`. */
export function import_meta_og_members(file: string): string[] {
	const source = ts.createSourceFile(
		file,
		readFileSync(file, 'utf8'),
		ts.ScriptTarget.Latest,
		true
	);
	const names: string[] = [];
	for (const statement of source.statements) {
		if (!ts.isInterfaceDeclaration(statement) || statement.name.text !== 'ImportMetaOg') continue;
		for (const member of statement.members)
			if (member.name && (ts.isIdentifier(member.name) || ts.isStringLiteral(member.name)))
				names.push(member.name.text);
	}
	return names;
}

const PLUGIN = Symbol.for('ogygia.plugin');

/**
 * The `import.meta.og` macros a plugin registers: its definition's `build` hook run against a
 * builder that records each `b.macro(name, …)` and answers every other call with a stand-in.
 */
export function plugin_macros(plugin: unknown): string[] {
	const def = (plugin as Record<symbol, { build?: (b: unknown) => void } | undefined>)[PLUGIN];
	if (!def) throw new Error('not an ogygia plugin (definePlugin)');
	const names: string[] = [];
	const any: unknown = new Proxy(() => {}, {
		get: (_t, key) => (key === Symbol.toPrimitive ? () => '' : any),
		apply: () => any
	});
	const builder = new Proxy(
		{
			root: '/app',
			routesDir: '/app/src/routes',
			macro: (name: string) => {
				names.push(name);
			}
		},
		{
			get: (target, key) =>
				typeof key === 'string' && key in target ? target[key as keyof typeof target] : any
		}
	);
	def.build?.(builder);
	return names;
}
