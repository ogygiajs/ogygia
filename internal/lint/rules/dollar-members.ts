/**
 * `ogygia/dollar-members`: a member the build rewrites starts with `$`, so a call site shows it is
 * compiled away, and a `$` member means exactly that. In package source:
 *
 * - A member of a macro (`$hot.$allow`) is written with its `$`: `$hot.allow(…)` is refused.
 * - Only the type a macro hands out declares a `$` member, and only one the build rewrites: class
 *   `Run` (packages/machine/src/run.ts), whose `$go`, `$move`, `$wait` and `$kind` the build
 *   compiles on a `$machine` machine (internal/macros/src/names.ts, `REWRITTEN`). Any other class
 *   or type member named with a `$` is refused.
 *
 * A rewritten member of a machine written without its `$` (`m.go(…)`) is the build's refusal, read
 * from types (internal/macros/src/machine-sites.ts).
 */
import { MACRO_NAMES, REWRITTEN } from '../../macros/src/names.ts';
import { ALL_SOURCE, type Context, type Node } from './shared.ts';

const MACROS: ReadonlySet<string> = new Set(MACRO_NAMES);

/** Each file that declares a type a macro hands out, with the `$` members it declares: the ones
 *  the build rewrites. */
const DECLARERS: ReadonlyArray<readonly [file: RegExp, members: ReadonlySet<string>]> = [
	[/(^|\/)packages\/machine\/src\/run\.ts$/, new Set(Object.keys(REWRITTEN))]
];

/** The declarations of a class or type member, whose key is its name. */
const MEMBERS: ReadonlyArray<string> = [
	'MethodDefinition',
	'PropertyDefinition',
	'AccessorProperty',
	'TSAbstractMethodDefinition',
	'TSAbstractPropertyDefinition',
	'TSAbstractAccessorProperty',
	'TSPropertySignature',
	'TSMethodSignature'
];

export const dollar_members = {
	meta: {
		type: 'problem',
		docs: {
			description:
				'A member the build rewrites starts with $, and only the type a macro hands out declares one.'
		}
	},
	create(context: Context) {
		const file = (context.filename ?? context.getFilename?.() ?? '').replaceAll('\\', '/');
		if (!ALL_SOURCE.test(file)) return {};
		const declares = DECLARERS.find(([re]) => re.test(file))?.[1] ?? null;
		const declared = (node: Node) => {
			const key = node.key as Node | undefined;
			if (node.computed || key?.type !== 'Identifier') return;
			const name = key.name as string;
			if (!name.startsWith('$')) return;
			if (declares?.has(name)) return;
			context.report({
				node: key,
				message:
					declares === null
						? `${name} starts with $, which says the build rewrites it: only the type a macro hands out declares a $ member. Name it without the $.`
						: `${name} starts with $, but the build does not rewrite it (internal/macros/src/names.ts, REWRITTEN): name it without the $, or make the build rewrite it.`
			});
		};
		const visitors: Record<string, (node: Node) => void> = {
			MemberExpression(node: Node) {
				const object = node.object as Node;
				const property = node.property as Node;
				if (
					node.computed ||
					object.type !== 'Identifier' ||
					!MACROS.has(object.name as string) ||
					property.type !== 'Identifier' ||
					(property.name as string).startsWith('$')
				)
					return;
				context.report({
					node: property,
					message: `${object.name as string}.${property.name as string}: the build rewrites a macro's members, so each starts with $ (${object.name as string}.$${property.name as string}).`
				});
			}
		};
		for (const type of MEMBERS) visitors[type] = declared;
		return visitors;
	}
};
