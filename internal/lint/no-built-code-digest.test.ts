// `ogygia/no-built-code-digest` (./plugin.ts, #2201): a digest over the code the bundler hands back
// for a module changes with the build cache's warmth, not with the source. Linted for real: files in
// a temporary tree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { dedent } from '../../packages/core/src/contract/dedent.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const OXLINT = path.join(ROOT, 'node_modules/.bin/oxlint');

/** The lines the rule reports over `source`, written at `rel` in a temporary tree. */
function reported(source: string, rel = 'packages/demo/src/vite/digest.ts'): number[] {
	const dir = mkdtempSync(path.join(tmpdir(), 'og-no-built-code-digest-'));
	try {
		const file = path.join(dir, rel);
		mkdirSync(path.dirname(file), { recursive: true });
		writeFileSync(file, source);
		const config = path.join(dir, '.oxlintrc.json');
		writeFileSync(
			config,
			JSON.stringify({
				plugins: ['typescript'],
				jsPlugins: [path.join(ROOT, 'internal/lint/plugin.ts')],
				rules: { 'ogygia/no-built-code-digest': 'error' }
			})
		);
		let out = '';
		try {
			out = execFileSync(OXLINT, ['-c', config, '--format', 'unix', file], {
				cwd: dir,
				encoding: 'utf8'
			});
		} catch (e) {
			out = String((e as { stdout?: string }).stdout ?? '');
		}
		return [...out.matchAll(/:(\d+):\d+: .*no-built-code-digest/g)].map((m) => Number(m[1]));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

test('a hash fed a module’s built code is reported, read in place or through a variable', () => {
	const source = dedent`
		export function name_of(ctx, id) {
			return createHash('sha256').update(ctx.getModuleInfo(id)?.code ?? '').digest('hex');
		}
		export function name_by_variable(ctx, id) {
			const info = ctx.getModuleInfo(id)!;
			return id64(info.code);
		}
		export function name_by_pattern(ctx, id) {
			const { code } = ctx.getModuleInfo(id);
			return content_hash(code);
		}
		export function name_by_key(ctx, id) {
			return bucket32(ctx.getModuleInfo(id)['code']);
		}
	`;
	assert.deepEqual(reported(source), [2, 6, 9, 13]);
});

test('a digest that gathers the code first, over the graph, is reported where it reads it', () => {
	const source = dedent`
		interface GraphInfo {
			importedIds: readonly string[];
			code?: string | null;
		}
		export function card_digest(start: string, info: (id: string) => GraphInfo | null): string {
			const seen = new Map<string, string | null>();
			const stack = [start];
			while (stack.length) {
				const id = stack.pop()!;
				const i = info(id);
				seen.set(id, i?.code ?? null);
				if (i) stack.push(...i.importedIds);
			}
			const hash = createHash('sha256');
			for (const [id, code] of seen) hash.update(id + code);
			return hash.digest('hex');
		}
	`;
	assert.deepEqual(reported(source), [11]);
});

test('a reader typed by the bundler’s own names is a module’s info too', () => {
	const source = dedent`
		export function by_type(infos: ModuleInfo[], one: ModuleInfo): string {
			return digest(one.code);
		}
		export function by_method(read: PluginContext['getModuleInfo'], id: string): string {
			return digest(read(id)!.code);
		}
		export function in_a_loop(ids: string[], read: (id: string) => ModuleInfo | null): string {
			const h = createHash('sha256');
			ids.forEach((id) => h.update(read(id)!.code!));
			return h.digest('hex');
		}
	`;
	assert.deepEqual(reported(source), [2, 5, 9]);
});

test('a digest made by a helper of the file, whatever its name, is a digest', () => {
	const source = dedent`
		function short(text) {
			return createHash('sha256').update(text).digest('hex').slice(0, 8);
		}
		export function name_of(ctx, id) {
			return short(ctx.getModuleInfo(id).code);
		}
		const tag = (text) => createHash('sha256').update(text).digest('hex');
		export const tag_of = (ctx, id) => tag(ctx.getModuleInfo(id).code);
	`;
	assert.deepEqual(reported(source), [5, 8]);
});

test('source bytes, a module’s other facts, other code, and built code nobody hashes stay', () => {
	const source = dedent`
		export function by_source(ctx, id) {
			const info = ctx.getModuleInfo(id);
			return createHash('sha256').update(readFileSync(id)).update(info.importedIds.join()).digest('hex');
		}
		export function size_of(ctx, id) {
			return ctx.getModuleInfo(id).code.length;
		}
		export function by_error(e) {
			return id64(e.code);
		}
		export function plugin() {
			return {
				load(id) {
					return id64(id);
				},
				buildEnd() {
					return this.getModuleInfo('a').code;
				}
			};
		}
	`;
	assert.deepEqual(reported(source), []);
});

test('a site that must says why on the line before, and code outside package source is not read', () => {
	const source = dedent`
		export function name_of(ctx, id) {
			// oxlint-disable-next-line ogygia/no-built-code-digest -- a virtual module has no file
			return id64(ctx.getModuleInfo(id).code);
		}
	`;
	assert.deepEqual(reported(source), []);
	const bare = source.replace(/^.*oxlint-disable.*\n/m, '');
	assert.deepEqual(reported(bare), [2]);
	assert.deepEqual(reported(bare, 'packages/demo/test/digest.ts'), []);
});
