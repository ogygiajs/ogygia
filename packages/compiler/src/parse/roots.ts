import { parse, type AST } from 'svelte/compiler';
import { parse_module, type AstNode } from './oxc.ts';
import { blank_styles } from '../blank-styles.ts';

/** A module's code as AST roots: oxc's program for a script; for a `.svelte` file, its module
 *  script, its instance script and its template. `module` is the root whose exports are the
 *  module's own: the program of a script, the module script of a component (null without one; an
 *  instance script's exports are the component's props, not module exports). Null when the code
 *  does not parse. */
export type Roots = AstNode[] & { readonly module: AstNode | null };

export function parse_roots(code: string, id: string, kind: 'svelte' | 'script'): Roots | null {
	if (kind === 'script') {
		const r = parse_module(code, id);
		return r.ok && r.program ? Object.assign([r.program], { module: r.program }) : null;
	}
	let ast: AST.Root;
	try {
		ast = parse(blank_styles(code), { modern: true, filename: id });
		// oxlint-disable-next-line ogygia/no-silent-failures -- null is "did not parse"; seed shaping answers 'all' for it, the context hint says nothing
	} catch {
		return null;
	}
	const roots: AstNode[] = [];
	if (ast.module?.content) roots.push(ast.module.content);
	if (ast.instance?.content) roots.push(ast.instance.content);
	if (ast.fragment) roots.push(ast.fragment);
	return Object.assign(roots, { module: ast.module?.content ?? null });
}
