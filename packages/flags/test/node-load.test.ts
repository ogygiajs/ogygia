// Node loads @ogygia/flags the way it loads an installed package (an app's `ssr.external`, a script),
// not through Vite: nothing an entry reaches may need Vite (a `.svelte` file, a virtual module), and
// every package it imports must load in plain Node. The members module is the app's: `flags()` puts
// its import in the app's own code, which Vite compiles (profiler-dev-open.spec.ts runs it all in a
// real dev server).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { dedent } from '@ogygia/core/contract';
import { flags as flagsPlugin } from '../src/vite.ts';
import { defineFlags } from '../src/index.ts';
import { instance_of } from '../src/instance.ts';
import { MEMBERS_KEY } from '../src/members-id.ts';

const ROOT = path.join(import.meta.dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
	exports: Record<string, { default?: string }>;
};
/** Entries that run only where Vite does: `testing` (under Vitest, with core's server handle). */
const UNDER_VITE = new Set(['./testing']);

/** A value import or re-export (not `import type`), or a dynamic import. */
const IMPORT_RE =
	/^\s*(?:import|export)\s(?!type\s)[^;]*?\bfrom\s*['"]([^'"]+)['"]|^\s*import\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/gm;

/** Every specifier `file` reaches through its value imports, following the relative ones. */
function reached(file: string, seen = new Set<string>(), out = new Set<string>()): Set<string> {
	if (seen.has(file)) return out;
	seen.add(file);
	for (const m of fs.readFileSync(file, 'utf8').matchAll(IMPORT_RE)) {
		const spec = (m[1] ?? m[2] ?? m[3])!;
		if (spec.startsWith('.')) reached(path.resolve(path.dirname(file), spec), seen, out);
		else out.add(spec);
	}
	return out;
}

afterEach(() => vi.restoreAllMocks());

test('every server entry loads in Node outside Vite', () => {
	const specs = new Set<string>();
	for (const [entry, v] of Object.entries(pkg.exports)) {
		if (UNDER_VITE.has(entry) || !v.default) continue;
		const src = path.join(ROOT, v.default.replace(/^\.\/dist\//, 'src/').replace(/\.js$/, '.ts'));
		for (const s of reached(src)) specs.add(s);
	}
	const vite_only = [...specs].filter(
		(s) =>
			s.startsWith('virtual:') ||
			s.startsWith('ogygia:') ||
			s.startsWith('$app/') ||
			s.endsWith('.svelte')
	);
	expect(vite_only).toEqual([]);
	const failed: string[] = [];
	for (const s of [...specs].filter((s) => s.startsWith('@ogygia/') || s.startsWith('ogygia'))) {
		const res = spawnSync(
			process.execPath,
			['--input-type=module', '-e', `await import(${JSON.stringify(s)})`],
			{
				encoding: 'utf8',
				cwd: ROOT,
				env: { ...process.env, NODE_OPTIONS: '' }
			}
		);
		if (res.status !== 0)
			failed.push(
				`${s}: ${/\b(ERR_[A-Z_]+)/.exec(res.stderr)?.[1] ?? res.stderr.trim().split('\n')[0]}`
			);
	}
	expect(failed).toEqual([]);
});

test('flags() puts the members import in the module that defines an instance', () => {
	const plugin = flagsPlugin() as unknown as {
		transform(code: string, id: string, opts?: { ssr?: boolean }): { code: string } | null;
	};
	const code = `${dedent`
		import { defineFlags } from '@ogygia/flags';
		export const flags = defineFlags({ id: 'a' });
	`}\n`;
	const out = plugin.transform(code, '/app/src/lib/server/flags.ts', { ssr: true });
	expect(out?.code.startsWith(code)).toBe(true);
	expect(out?.code).toContain('import("virtual:ogygia/flags-members")');
	expect(plugin.transform(code, '/app/src/lib/flags.ts', { ssr: false })).toBe(null);
});

test('an instance loads the members module flags() registered', async () => {
	const g = globalThis as Record<symbol, unknown>;
	const key = Symbol.for(MEMBERS_KEY);
	const before = g[key];
	let loaded = 0;
	g[key] = async () => ({
		modules: {
			'src/a.ts': async () => {
				loaded++;
			}
		}
	});
	try {
		const flags = defineFlags({ id: 'registered', adapters: [] });
		expect(await instance_of(flags).members()).toEqual({ state: 'complete' });
		expect(loaded).toBe(1);
	} finally {
		g[key] = before;
	}
});
