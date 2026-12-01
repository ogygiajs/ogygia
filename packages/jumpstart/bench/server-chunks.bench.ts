// The work jumpstart adds to a server build: Rolldown asks each group about every module (the
// framework test, the shared test, the registry name), the built graph is walked once for the shared
// chunk and each module's code read for a path beside itself, and, under strictExecutionOrder, for a
// top-level await under its import cycles (one dependency in ten imports the next, which imports it
// back and awaits in a function), and the build's report reads every chunk's imports and says what
// it found. Sized like the research fixture: 225 blocks, about 1,000 modules.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseAst } from 'rolldown/parseAst';
import { bench } from '@bench/heisenbench/bench';
import { dedent } from '@ogygia/core/plugin/utils';
import { Options } from '../src/options.ts';
import { reads_beside } from '../src/beside.ts';
import { ServerChunks, type OutputChunk } from '../src/server-chunks.ts';

fs.mkdirSync(path.join(os.tmpdir(), 'jumpstart-bench-app'), { recursive: true });
const ROOT = fs.realpathSync(path.join(os.tmpdir(), 'jumpstart-bench-app'));
fs.writeFileSync(path.join(ROOT, 'package.json'), '{}');

type Info = { isEntry: boolean; importedIds: string[]; code: string };

/** An app of `blocks` blocks in one registry, a Svelte page marking one more, its graph and ids.
 *  Every 50th dependency module reads a file beside itself. */
function app(blocks: number) {
	const src = `${ROOT}/src`;
	const registry = `${src}/lib/registry.ts`;
	const block = (i: number) => `${src}/lib/blocks/B${i}.svelte`;
	const wrapper = (i: number) => `ogygia:region/wrapper/b${i}.svelte`;
	const hosts = new Map<string, Set<string>>([
		[registry, new Set(Array.from({ length: blocks }, (_, i) => [wrapper(i), block(i)]).flat())],
		[`${src}/routes/inline/+page.svelte`, new Set([`${src}/lib/Inline.svelte`])]
	]);
	const info = new Map<string, Info>();
	const dep = (i: number) => `/x/node_modules/.pnpm/dep${i % 7}/node_modules/dep${i % 7}/f${i}.js`;
	const util = (i: number) => `${src}/lib/util/u${i}.js`;
	const svelte = (name: string) => dedent`
		import { escape } from 'svelte/internal/server';
		export default function ${name}($$renderer) { $$renderer.push('<p>${name}</p>'); }
	`;
	info.set(`${src}/routes/p/+page.svelte`, {
		isEntry: true,
		importedIds: [registry],
		code: svelte('Page')
	});
	info.set(`${src}/routes/inline/+page.svelte`, {
		isEntry: true,
		importedIds: [`${src}/lib/Inline.svelte`],
		code: svelte('Inline')
	});
	info.set(`${src}/lib/Inline.svelte`, {
		isEntry: false,
		importedIds: [util(0)],
		code: svelte('Inline')
	});
	info.set(registry, {
		isEntry: false,
		importedIds: Array.from({ length: blocks }, (_, i) => wrapper(i)),
		code: `export const blocks = { ${Array.from({ length: blocks }, (_, i) => `b${i}: () => import('./blocks/B${i}.svelte')`).join(', ')} };\n`
	});
	for (let i = 0; i < blocks; i++) {
		info.set(wrapper(i), { isEntry: false, importedIds: [block(i)], code: svelte(`W${i}`) });
		info.set(block(i), {
			isEntry: false,
			importedIds: [util(i % 40), dep(i % 300)],
			code: svelte(`B${i}`)
		});
	}
	for (let i = 0; i < 40; i++)
		info.set(util(i), {
			isEntry: false,
			importedIds: [dep(i)],
			code: `export const u${i} = (n) => n * ${i}; // import.meta.env is not read here\n`
		});
	for (let i = 0; i < 300; i++)
		info.set(dep(i), {
			isEntry: false,
			importedIds: i % 10 === 0 ? [dep(i + 1)] : i % 10 === 1 ? [dep(i - 1)] : [],
			code:
				i % 50 === 0
					? dedent`
							const here = dirname(fileURLToPath(import.meta.url));
							export const f${i} = readFileSync(join(here, 'f${i}.wasm'));
						`
					: i % 10 === 1
						? `export async function f${i}() { return await Promise.resolve(${i}); }\n`
						: `export const f${i} = ${i};\n`
		});
	const bundle: Record<string, OutputChunk> = {};
	for (let i = 0; i < 250; i++)
		bundle[`chunks/c${i}.js`] = {
			type: 'chunk',
			imports: ['chunks/server.js', i % 50 === 0 ? 'sharp' : 'node:fs'],
			dynamicImports: i % 25 === 0 ? [`pg/p${i}`] : []
		};
	const modules: Record<string, { code: string }> = {};
	let n = 0;
	for (const [id, m] of info) {
		const init = `init_${n++}`;
		const hoisted = m.code.startsWith('export async function')
			? m.code.slice('export '.length)
			: '';
		modules[id] = {
			code: `${hoisted}function ${init}() { return (${init} = __esmMin((() => { globalThis.n = ${n}; })))(); }\n`
		};
	}
	const output: Record<string, OutputChunk> = {
		'chunks/server.js': { type: 'chunk', imports: [], dynamicImports: [], modules }
	};
	return { hosts, info, ids: [...info.keys()], bundle, output };
}

function shaped(blocks: number) {
	const a = app(blocks);
	const chunks = new ServerChunks(new Options({ external: ['sharp'] }));
	chunks.root(ROOT);
	chunks.attach({ hosts: () => a.hosts });
	chunks.environment('1.3.4');
	chunks.strict(undefined);
	return { a, chunks };
}

bench(
	'jumpstart: the groups asked about every module of a 225-block build, after the graph walk',
	({ a, chunks }) => {
		chunks.regions.reset();
		chunks.graph(a.ids, (id) => a.info.get(id) ?? null, parseAst);
		let n = chunks.stuck(a.output, parseAst) === null ? 0 : 1;
		for (const id of a.ids) {
			if (chunks.framework(id)) n++;
			else if (chunks.shared(id)) n++;
			else if (chunks.region(id) !== null) n++;
		}
		return n;
	},
	{
		setup: () => shaped(225),
		scale: (_ctx, k) => shaped(225 * k)
	}
);

bench(
	'jumpstart: the external report over 250 server chunks',
	({ a, chunks }) => chunks.externals(a.bundle, ['pg']).report(),
	{ setup: () => shaped(10) }
);

type Group = { name: string | ((id: string) => string | null); test?: (id: string) => boolean };

bench(
	"jumpstart: the options checked, a misspelled one refused, and Rolldown's group closures asked about every module",
	({ a, groups }) => {
		let n = new Options({ external: ['sharp', 'pg', 'sharp'] }).external.length;
		for (const bad of [{ externals: [] }, { external: [''] }])
			try {
				new Options(bad as never);
			} catch (e) {
				n += String(e).length;
			}
		for (const id of a.ids)
			for (const g of groups) {
				if (g.test?.(id)) n++;
				if (typeof g.name === 'function' && g.name(id) !== null) n++;
			}
		return n + new Options().external.length;
	},
	{
		setup: () => {
			const { a, chunks } = shaped(225);
			chunks.graph(a.ids, (id) => a.info.get(id) ?? null, parseAst);
			const env = chunks.environment('1.3.4') as {
				build: { rolldownOptions: { output: { codeSplitting: { groups: Group[] } } } };
			};
			return { a, groups: env.build.rolldownOptions.output.codeSplitting.groups };
		}
	}
);

bench(
	"jumpstart: the build's warnings, on Rolldown versions old and new, after a 225-block graph",
	({ chunks }) => {
		let n = 0;
		for (const version of ['1.2.16', '1.3.3-canary.1', '1.3.4', '2.0.0', 'unknown']) {
			chunks.environment(version);
			chunks.strict(undefined);
			n += chunks.order()?.length ?? 0;
		}
		n += chunks.stopped({
			module: `${ROOT}/src/db.js`,
			cycle: [`${ROOT}/src/a.js`, `${ROOT}/src/a.js`]
		}).message.length;
		return n + (chunks.beside()?.length ?? 0);
	},
	{
		setup: () => {
			const { a, chunks } = shaped(225);
			chunks.graph(a.ids, (id) => a.info.get(id) ?? null, parseAst);
			return { chunks };
		}
	}
);

const DEP_1 = '/x/node_modules/.pnpm/dep1/node_modules/dep1/f1.js';
const READS = [
	`const req = createRequire(import.meta.url);\nreq.resolve('./x.json');`,
	'const u = new URL(`./${name}.wasm`, import.meta.url);',
	'const f = `${__dirname}/x.node`;',
	`function f(){const e=n.dirname(t.fileURLToPath(import.meta.url));return e}function g(e){return n.join(e,"x")}`
];

bench(
	"jumpstart: a 225-block strict build's output with a top-level await under a cycle, found and named, and a read beside a module in each shape",
	({ a, chunks, output }) => {
		const found = chunks.stuck(output, parseAst);
		let n = found === null ? 0 : chunks.stopped(found).message.length;
		for (const code of READS) if (reads_beside(code, 'es', parseAst)) n++;
		return n + a.ids.length;
	},
	{
		setup: () => {
			const { a, chunks } = shaped(225);
			chunks.graph(a.ids, (id) => a.info.get(id) ?? null, parseAst);
			const modules = { ...a.output['chunks/server.js']!.modules };
			modules[DEP_1] = {
				code: 'function init_t() { return (init_t = __esmMin((async () => { await x; })))(); }\n'
			};
			const output: Record<string, OutputChunk> = {
				'chunks/server.js': { type: 'chunk', modules }
			};
			return { a, chunks, output };
		}
	}
);

bench(
	'jumpstart: the report when every dependency is inside the bundle',
	({ chunks }) => chunks.externals({}, []).report(),
	{ setup: () => shaped(1) }
);
