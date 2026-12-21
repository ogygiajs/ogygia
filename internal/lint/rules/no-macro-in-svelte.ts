// ── ogygia/no-macro-in-svelte ─────────────────────────────────────────────
// ogygia's build-time macros ($dev, $await, …, internal/macros/src/names.ts) compile only in plain
// .ts source. In a .svelte file `$dev` reads a store named `dev`, and in a .svelte.ts or .svelte.js
// module Svelte refuses an unknown `$` name: the macro compiler never reads either, so a macro
// there would ship as written. The same holds for the makers of `@ogygia/machine` whose options
// the build checks (`flights`, `queue`, …, names.ts `CHECKED_MAKERS`): in a Svelte file their call
// keeps its runtime checks, which a .ts module's call sheds. Package source only (an app's own
// stores keep any name).

import { CHECKED_MAKERS, MACRO_NAMES } from '../../macros/src/names.ts';
import { ALL_SOURCE, type Context, type Node } from './shared.ts';

const SVELTE_RE = /\.svelte(\.[cm]?[jt]s)?$/;
const NAMES: ReadonlySet<string> = new Set(MACRO_NAMES);
const MAKERS: ReadonlySet<string> = new Set(CHECKED_MAKERS);

export const no_macro_in_svelte = {
	meta: {
		type: 'problem',
		docs: { description: "ogygia's macros are never written in a Svelte file." }
	},
	create(context: Context) {
		const file = (context.filename ?? context.getFilename?.() ?? '').replaceAll('\\', '/');
		if (!ALL_SOURCE.test(file) || !SVELTE_RE.test(file)) return {};
		const makers = new Map<string, string>();
		return {
			ImportDeclaration(node: Node) {
				if (node.source.value !== '@ogygia/machine' || node.importKind === 'type') return;
				for (const s of node.specifiers as Node[]) {
					if (s.type !== 'ImportSpecifier' || s.importKind === 'type') continue;
					const name = (s.imported.name ?? s.imported.value) as string;
					if (MAKERS.has(name)) makers.set(s.local.name as string, name);
				}
			},
			CallExpression(node: Node) {
				const callee = node.callee as Node;
				const keyed =
					callee.type === 'CallExpression' &&
					callee.callee.type === 'MemberExpression' &&
					!callee.callee.computed &&
					callee.callee.property.name === 'keyed'
						? (callee.callee.object as Node)
						: null;
				const at = keyed ?? callee;
				const name = at.type === 'Identifier' ? makers.get(at.name as string) : undefined;
				if (name === undefined) return;
				context.report({
					node,
					message: `${name}(…) in a Svelte file keeps its runtime option checks: the build checks a maker's options, and drops those checks, only in plain .ts source. Make it in a .ts module and import it.`
				});
			},
			Identifier(node: Node) {
				const name = node.name as string;
				if (!NAMES.has(name)) return;
				const parent = node.parent as Node | undefined;
				if (
					(parent?.type === 'MemberExpression' && parent.property === node && !parent.computed) ||
					(parent?.type === 'Property' && parent.key === node && !parent.computed)
				)
					return;
				context.report({
					node,
					message: `${name} is one of ogygia's build-time macros, which compile only in plain .ts source: a Svelte file would ship it as written. Write the plain code here, or move it to a .ts module.`
				});
			}
		};
	}
};
