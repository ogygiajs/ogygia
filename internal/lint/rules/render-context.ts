// ── ogygia/render-context ─────────────────────────────────────────────────
// Every `svelte/server` `render()` in packages/core/src passes a `context` from
// server/kit-context.ts: otherwise federated and held regions lose the page store (#2976).

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Context, Node } from './shared.ts';

const CORE_SOURCE = /(^|\/)packages\/core\/src\//;
const SVELTE_SERVER = 'svelte/server';
const KIT_CONTEXT_MODULE = /(^|\/)kit-context(\.[cm]?[jt]s)?$/;
const KIT_PRODUCERS = new Set(['kit_render_context', 'held_root_context']);
const MESSAGE_RENDER_CONTEXT =
	'Every `svelte/server` `render()` in packages/core/src passes a `context` from server/kit-context.ts (`kit_render_context()` or `held_root_context()`, directly or through a helper): otherwise federated and held regions lose the page store (#2976).';

type Binding = { source: string; imported: string };

function name_of(node: unknown): string | undefined {
	const n = node as { type?: string; name?: string; value?: unknown } | undefined;
	if (!n) return undefined;
	if (n.type === 'Identifier') return n.name;
	if (n.type === 'Literal' && typeof n.value === 'string') return n.value;
	return undefined;
}

function clean(node: unknown): Node | null {
	let n = node as Node | null | undefined;
	while (n) {
		if (
			n.type === 'ParenthesizedExpression' ||
			n.type === 'TSAsExpression' ||
			n.type === 'TSSatisfiesExpression' ||
			n.type === 'TSNonNullExpression' ||
			n.type === 'ChainExpression'
		) {
			n = n.expression as Node;
			continue;
		}
		return n;
	}
	return null;
}

function unwrap_import(node: unknown): Node | null {
	let n = clean(node);
	while (n?.type === 'AwaitExpression') n = clean(n.argument);
	return n;
}

function is_svelte_server_import(node: unknown): boolean {
	const n = unwrap_import(node);
	return n?.type === 'ImportExpression' && name_of(n.source) === SVELTE_SERVER;
}

function static_key(node: Node | undefined): string | undefined {
	if (!node || node.computed) return undefined;
	return name_of(node.key);
}

/** The brace-matched body starting at `open`. */
function brace_block(text: string, open: number): string {
	let depth = 0;
	for (let i = open; i < text.length; i++) {
		if (text[i] === '{') depth++;
		else if (text[i] === '}') {
			depth--;
			if (depth === 0) return text.slice(open, i + 1);
		}
	}
	return text.slice(open);
}

/** The source of the function or arrow assigned to `name` in `text`, when found. */
function function_body(text: string, name: string): string | null {
	const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const fn = new RegExp(`\\bfunction\\s+${escaped}\\s*\\(`).exec(text);
	if (fn) {
		const open = text.indexOf('{', fn.index + fn[0].length);
		if (open !== -1) return brace_block(text, open);
	}
	const arrow = new RegExp(`\\b(?:const|let|var)\\s+${escaped}\\b[^=]*=`).exec(text);
	if (arrow) {
		const rest = text.slice(arrow.index + arrow[0].length);
		const brace = rest.indexOf('{');
		const semi = rest.indexOf(';');
		if (brace !== -1 && (semi === -1 || brace < semi)) return brace_block(rest, brace);
		return rest.slice(0, semi === -1 ? rest.length : semi);
	}
	return null;
}

const module_cache = new Map<string, string | null>();
const helper_cache = new Map<string, boolean>();

function module_text(file: string): string | null {
	if (!module_cache.has(file)) {
		try {
			module_cache.set(file, readFileSync(file, 'utf8'));
		} catch {
			module_cache.set(file, null);
		}
	}
	return module_cache.get(file) ?? null;
}

function resolve_module(from_file: string, source: string): string | null {
	if (!source.startsWith('.')) return null;
	const base = path.resolve(path.dirname(from_file), source);
	for (const candidate of [
		base,
		`${base}.ts`,
		`${base}.js`,
		`${base}.mts`,
		`${base}.cts`,
		`${base}/index.ts`
	])
		if (existsSync(candidate)) return candidate;
	return null;
}

/** Whether the imported helper `name` derives its return from a kit-context producer. */
function helper_uses_kit(from_file: string, source: string, name: string): boolean {
	const file = resolve_module(from_file, source);
	if (!file) return false;
	const key = `${file}#${name}`;
	const cached = helper_cache.get(key);
	if (cached !== undefined) return cached;
	let ok = false;
	const text = module_text(file);
	if (text) {
		const imports_kit = /from\s+['"][^'"]*kit-context(?:\.[cm]?[jt]s)?['"]/.test(text);
		const body = function_body(text, name);
		ok = imports_kit && body !== null && /\b(kit_render_context|held_root_context)\s*\(/.test(body);
	}
	helper_cache.set(key, ok);
	return ok;
}

export const render_context = {
	meta: {
		type: 'problem',
		docs: {
			description:
				'Every svelte/server render() in core passes its context from server/kit-context.ts.'
		}
	},
	create(context: Context) {
		const file = (context.filename ?? context.getFilename?.() ?? '').replaceAll('\\', '/');
		if (!CORE_SOURCE.test(file)) return {};
		const bindings = new Map<string, Binding>();
		const kit_producers = new Set<string>();
		const render_names = new Set<string>();
		const render_namespaces = new Set<string>();
		const local_functions = new Map<string, Node>();
		const derived = new Set<string>();
		const declarations: { name: string; value: Node }[] = [];
		const calls: Node[] = [];

		function mentions_kit(
			node: unknown,
			derived_set: ReadonlySet<string>,
			seen: ReadonlySet<string>
		): boolean {
			if (!node || typeof node !== 'object') return false;
			if (Array.isArray(node)) return node.some((n) => mentions_kit(n, derived_set, seen));
			const n = clean(node);
			if (!n || typeof n.type !== 'string') return false;
			if (n.type === 'Identifier') return derived_set.has((n as { name?: string }).name ?? '');
			if (n.type === 'CallExpression') {
				const callee = clean(n.callee);
				if (callee?.type === 'Identifier') {
					const name = (callee as { name?: string }).name;
					if (name && kit_producers.has(name)) return true;
					const fn = name ? local_functions.get(name) : undefined;
					if (name && fn && !seen.has(name)) {
						const inner = new Set(seen);
						inner.add(name);
						if (mentions_kit(fn, derived_set, inner)) return true;
					}
					const binding = name ? bindings.get(name) : undefined;
					if (
						name &&
						binding &&
						!seen.has(`import:${name}`) &&
						helper_uses_kit(file, binding.source, binding.imported)
					)
						return true;
				}
				if (mentions_kit(n.callee, derived_set, seen)) return true;
				return Array.isArray(n.arguments) && mentions_kit(n.arguments, derived_set, seen);
			}
			if (n.type === 'MemberExpression') {
				if (mentions_kit(n.object, derived_set, seen)) return true;
				return n.computed ? mentions_kit(n.property, derived_set, seen) : false;
			}
			if (n.type === 'Property') {
				if (n.computed && mentions_kit(n.key, derived_set, seen)) return true;
				return mentions_kit(n.value, derived_set, seen);
			}
			for (const [key, value] of Object.entries(n)) {
				if (
					key === 'parent' ||
					key === 'loc' ||
					key === 'range' ||
					key === 'start' ||
					key === 'end' ||
					key === 'type'
				)
					continue;
				if (value && typeof value === 'object' && mentions_kit(value, derived_set, seen))
					return true;
			}
			return false;
		}

		function recompute_derived(): void {
			let changed = true;
			while (changed) {
				changed = false;
				for (const declaration of declarations) {
					if (derived.has(declaration.name)) continue;
					if (mentions_kit(declaration.value, derived, new Set())) {
						derived.add(declaration.name);
						changed = true;
					}
				}
			}
		}

		function is_render_callee(call: Node): boolean {
			const callee = clean(call.callee);
			if (!callee) return false;
			if (callee.type === 'Identifier')
				return render_names.has((callee as { name?: string }).name ?? '');
			if (callee.type === 'MemberExpression' && !callee.computed) {
				if (name_of(callee.property) !== 'render') return false;
				const object = clean(callee.object);
				return (
					object?.type === 'Identifier' &&
					render_namespaces.has((object as { name?: string }).name ?? '')
				);
			}
			return false;
		}

		function passes_kit_context(call: Node): boolean {
			const args = call.arguments as Node[] | undefined;
			const options = args?.[1] ? clean(args[1]) : null;
			if (options?.type !== 'ObjectExpression') return false;
			for (const prop of (options.properties as Node[]) ?? []) {
				if (prop.type !== 'Property' || static_key(prop) !== 'context') continue;
				return mentions_kit(prop.value, derived, new Set());
			}
			return false;
		}

		return {
			Program(node: Node) {
				for (const stmt of (node.body as Node[]) ?? []) {
					if (stmt.type !== 'ImportDeclaration') continue;
					const source = name_of(stmt.source);
					if (!source) continue;
					const server = source === SVELTE_SERVER;
					const kit = KIT_CONTEXT_MODULE.test(source);
					for (const spec of (stmt.specifiers as Node[]) ?? []) {
						if (spec.type === 'ImportSpecifier') {
							const imported = name_of(spec.imported);
							const local = name_of(spec.local);
							if (!imported || !local) continue;
							bindings.set(local, { source, imported });
							if (server && imported === 'render') render_names.add(local);
							if (kit && KIT_PRODUCERS.has(imported)) kit_producers.add(local);
						} else if (spec.type === 'ImportNamespaceSpecifier') {
							const local = name_of(spec.local);
							if (local && server) render_namespaces.add(local);
						}
					}
				}
			},
			FunctionDeclaration(node: Node) {
				const name = (node.id as { name?: string } | undefined)?.name;
				if (name) local_functions.set(name, node);
			},
			VariableDeclarator(node: Node) {
				const id = node.id as Node | undefined;
				const init = node.init as Node | null | undefined;
				if (!id || !init) return;
				if (id.type === 'Identifier') {
					const name = (id as { name?: string }).name;
					if (!name) return;
					if (is_svelte_server_import(init)) render_namespaces.add(name);
					else {
						const member = unwrap_import(init);
						if (
							member?.type === 'MemberExpression' &&
							!member.computed &&
							name_of(member.property) === 'render' &&
							is_svelte_server_import(member.object)
						)
							render_names.add(name);
					}
					declarations.push({ name, value: init });
					const fn = clean(init);
					if (fn && (fn.type === 'ArrowFunctionExpression' || fn.type === 'FunctionExpression'))
						local_functions.set(name, init);
				} else if (id.type === 'ObjectPattern' && is_svelte_server_import(init)) {
					for (const prop of (id.properties as Node[]) ?? []) {
						if (prop.type !== 'Property' || static_key(prop) !== 'render') continue;
						const local = name_of(prop.value);
						if (local) render_names.add(local);
					}
				}
			},
			AssignmentExpression(node: Node) {
				const left = node.left as Node | undefined;
				const right = node.right as Node | undefined;
				if (left?.type === 'Identifier' && right) {
					const name = (left as { name?: string }).name;
					if (name) declarations.push({ name, value: right });
				}
			},
			CallExpression(node: Node) {
				calls.push(node);
			},
			'Program:exit'() {
				recompute_derived();
				for (const call of calls) {
					if (!is_render_callee(call)) continue;
					if (!passes_kit_context(call))
						context.report({ node: call, message: MESSAGE_RENDER_CONTEXT });
				}
			}
		};
	}
};
