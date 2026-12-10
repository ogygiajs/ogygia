import fs from 'node:fs';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { dedent } from '@ogygia/core/plugin/utils';
import { content, preprocess } from '@ogygia/content/vite';
import { code_of, hook } from '../vite-hooks.ts';
import { docs_content } from '../code/docs-content.ts';
import { expandApi } from './expand-api.ts';
import { WrittenPages } from '../code/written.ts';
import { api_key, DistStamp, extractModule, packageRoot, type ApiModule } from './extract.ts';
import os from 'node:os';
import path from 'node:path';
import { BuildCache, __set_build_cache_root } from '@ogygia/compiler';
import { renderModule } from './render.ts';

const run = (code: string, id: string, watched: string[] = []) =>
	hook(expandApi(new WrittenPages()), 'transform', watched)(code, id);

const PAGE = dedent`
	# Api

	> MODULE: @ogygia/content
`;

const ID = '/app/src/content/docs/api/+doc.svx';

test('a page imported as text (?raw, ?url, ?inline) is left as written: its directive is not expanded', async () => {
	for (const q of ['?raw', '?url', '?inline']) assert.equal(await run(PAGE, `${ID}${q}`), null);
});

test('a page with no directive is left alone', async () => {
	assert.equal(
		await run(
			dedent`
				# Api

				No reference here.
			`,
			ID
		),
		null
	);
});

test('the d.ts files a reference reads are watched, so a build:lib in dev recompiles the page', async () => {
	const watched: string[] = [];
	await run(PAGE, ID, watched);
	assert.ok(watched.length > 0);
	assert.ok(watched.every((file) => file.endsWith('.d.ts')));
});

test('a build reads the d.ts stamps once for all its pages, and again after a d.ts changes', async (t) => {
	const plugin = expandApi(new WrittenPages());
	const transform = hook(plugin, 'transform');
	const reads = t.mock.method(fs, 'readdirSync');
	const page = () => transform(PAGE, ID);
	await page();
	const first = reads.mock.callCount();
	assert.ok(first > 0);
	await page();
	await page();
	assert.equal(reads.mock.callCount(), first);
	await hook(plugin, 'watchChange')('/app/node_modules/@ogygia/content/dist/index.d.ts');
	await page();
	assert.equal(reads.mock.callCount(), first * 2);
});

test('a page whose frontmatter only a lenient parser reads (title: @ogygia/content) still expands', async () => {
	const out = code_of(
		await run(
			dedent`
				---
				title: @ogygia/content
				---

				> MODULE: @ogygia/content
			`,
			ID
		)
	);
	assert.ok(out !== null);
	assert.match(out, /title: @ogygia\/content/);
	assert.doesNotMatch(out, /> MODULE:/);
});

test('a brace the reference writes outside its code is a character, and inside its code stays a brace', async () => {
	const out = code_of(await run(PAGE, ID));
	assert.ok(out !== null);
	assert.match(out, /&#123;[^\n]*&#125;/);
	assert.match(out, /```[^`]*\{[^`]*```/);
});

const EXPORT_FILE = '/app/src/content/docs/api/+doc.svx';

async function compiled_reference(mod: ApiModule): Promise<string> {
	const [, ...vite] = content(docs_content);
	let code = renderModule(mod);
	for (const plugin of vite)
		if (plugin.transform)
			code = code_of(await hook(plugin, 'transform')(code, EXPORT_FILE)) ?? code;
	const [group] = preprocess();
	const out = await group?.markup?.({ content: code, filename: EXPORT_FILE });
	assert.ok(out);
	return out.code.slice(out.code.indexOf('</script>'));
}

test('a rendered export reads its JSDoc as CommonMark: one strong, real emphasis, indented code, straight quotes, its kind in a paragraph', async () => {
	const html = await compiled_reference({
		id: '@ogygia/example',
		files: [],
		exports: [
			{
				name: 'cached',
				kind: 'function',
				text: 'function cached(key: string): Hit;',
				doc: dedent`
					Reads **one** entry, *quickly*. It's a "hit" or not -- and so on...

					    const hit = cached('a');
				`,
				params: [{ name: 'key', doc: "the entry's key, 'a' or 'b'" }],
				examples: [],
				returns: "('hit' | 'miss')",
				members: []
			}
		]
	});
	assert.match(html, /<p><span class="api-kind api-kind--function">function<\/span><\/p>/);
	assert.match(html, /<strong>Exports<\/strong>/);
	assert.match(html, /<strong>Returns<\/strong>/);
	assert.match(html, /Reads <strong>one<\/strong> entry, <em>quickly<\/em>\./);
	assert.doesNotMatch(html, /<strong><strong>|<strong>\s*<strong>/);
	assert.match(html, /It(?:'|&#39;)s a (?:"|&quot;)hit(?:"|&quot;) or not -- and so on\.\.\./);
	assert.match(
		html,
		/the entry(?:'|&#39;)s key, (?:'|&#39;)a(?:'|&#39;) or (?:'|&#39;)b(?:'|&#39;)/
	);
	assert.match(html, /\((?:'|&#39;)hit(?:'|&#39;) \| (?:'|&#39;)miss(?:'|&#39;)\)/);
	assert.match(html, /<pre[^>]*>[\s\S]*cached[\s\S]*<\/pre>/);
	assert.doesNotMatch(html, /<p>const hit/);
});

const extract_in_new_process = (n: number): Promise<typeof import('./extract.ts')> =>
	import(`./extract.ts?process=${n}`);

const extract_with_typescript = (version: string, n: number, t: TestContext) => {
	const read = fs.readFileSync;
	t.mock.method(fs, 'readFileSync', (file: fs.PathOrFileDescriptor, ...rest: unknown[]) =>
		String(file).endsWith(`typescript${path.sep}package.json`)
			? JSON.stringify({ version })
			: (read as (...a: unknown[]) => unknown)(file, ...rest)
	);
	return extract_in_new_process(n);
};

test('a reference kept under one TypeScript version is not read back under another', async (t) => {
	const under_old = await extract_with_typescript('5.0.0', 101, t);
	const old_key = under_old.api_key('@ogygia/machine', 'stamp');
	t.mock.restoreAll();
	const under_same = await extract_with_typescript('5.0.0', 102, t);
	assert.equal(under_same.api_key('@ogygia/machine', 'stamp'), old_key);
	t.mock.restoreAll();
	const under_new = await extract_with_typescript('5.1.0', 103, t);
	assert.notEqual(under_new.api_key('@ogygia/machine', 'stamp'), old_key);
});

test("a new process reads a module's reference from the build cache, with no TypeScript program", async (t) => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-api-ref-'));
	__set_build_cache_root(dir);
	t.after(() => {
		__set_build_cache_root(undefined);
		fs.rmSync(dir, { recursive: true, force: true });
	});
	const stamp = new DistStamp();
	const kept: ApiModule = { id: '@ogygia/machine', exports: [], files: ['/kept.d.ts'] };
	new BuildCache<{ mod: ApiModule; deps: string[]; stamps: number[] }>('api-ref').set(
		api_key('@ogygia/machine', stamp.read()),
		{ mod: kept, deps: [], stamps: [] }
	);
	assert.deepEqual(await extractModule('@ogygia/machine', stamp), kept);
});

test("a new process reads a reference again when a d.ts it was read from changed, in a package outside the d.ts stamp (ogygia/vite's export * from @ogygia/compiler/vite)", async (t) => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-api-ref-'));
	__set_build_cache_root(dir);
	const dts = path.join(packageRoot('@ogygia/compiler'), 'dist/vite/plugin-api.d.ts');
	const before = fs.readFileSync(dts, 'utf8');
	const { atime, mtime } = fs.statSync(dts);
	t.after(() => {
		fs.writeFileSync(dts, before);
		fs.utimesSync(dts, atime, mtime);
		__set_build_cache_root(undefined);
		fs.rmSync(dir, { recursive: true, force: true });
	});
	const process_one = await extract_in_new_process(1);
	const doc_of = (mod: ApiModule) => mod.exports.find((e) => e.name === 'definePlugin')?.doc;
	const first = await process_one.extractModule('ogygia/vite', new process_one.DistStamp());
	assert.match(doc_of(first) ?? '', /lists beside/);

	const edited = before.replace(
		'/** A plugin, as the Vite plugin the app lists beside `ogygia()`. */',
		'/** The doc after an edit. */'
	);
	assert.notEqual(edited, before);
	fs.writeFileSync(dts, edited);
	fs.utimesSync(dts, atime, new Date(mtime.getTime() + 5000));

	const process_two = await extract_in_new_process(2);
	const second = await process_two.extractModule('ogygia/vite', new process_two.DistStamp());
	assert.equal(doc_of(second), 'The doc after an edit.');
});
