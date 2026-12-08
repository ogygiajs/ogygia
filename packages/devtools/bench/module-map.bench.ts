// The profiler's module map on a server chunk the way a big app's build writes one (#2718): each
// module's code with its import lines dropped, no region markers, in the bundler's order. Its steps
// grow with the chunk, never with chunk × modules; and closeBundle, the chunks on disk unchanged,
// reuses the map writeBundle made instead of computing it a second time.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bench } from '@bench/heisenbench/bench';
import { build_module_map } from '../src/build/module-map.ts';
import { module_map_on_disk } from '../src/build/profiler-maps.ts';

/** A chunk of `k` modules, six lines of code each, every one opening with an import the bundler
 *  dropped, and the bundle that names them. */
function server_chunk(k: number, moved = 0) {
	const modules: Record<string, { code: string }> = {};
	const parts: string[] = ['"use strict";'];
	for (let i = 0; i < k; i++) {
		const body = Array.from(
			{ length: 6 },
			(_, j) => `export const value_${i}_${j} = compute(${i}, ${j}, 'the module text');`
		).join('\n');
		modules[`/app/src/lib/m${i}.ts`] = {
			code: ["import { compute } from './compute.ts';", body, ''].join('\n')
		};
		parts.push(body);
	}
	// the last `moved` modules written first: each is behind the cursor when its turn comes
	const order = [...parts.slice(parts.length - moved), ...parts.slice(0, parts.length - moved)];
	const code = `${order.join('\n')}\n`;
	return {
		'chunks/server.js': { type: 'chunk', fileName: 'chunks/server.js', code, modules }
	} as Record<string, unknown>;
}

for (const k of [1000, 10000, 30000])
	bench(
		`build_module_map: a server chunk of ${k} modules`,
		({ bundle }) => build_module_map(bundle, '/app').map.chunks['chunks/server.js']?.length,
		{ setup: () => ({ bundle: server_chunk(k) }) }
	);

bench(
	'build_module_map: 1000 modules, the last 10 written first (looked for across the chunk)',
	({ bundle }) => build_module_map(bundle, '/app').map.chunks['chunks/server.js']?.length,
	{ setup: () => ({ bundle: server_chunk(1000, 10) }) }
);

const OUT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'og-module-map-bench-')));

bench(
	"closeBundle's module map over 10000 modules, the chunks on disk unchanged since writeBundle",
	({ dir, bundle, written }) =>
		module_map_on_disk(dir, bundle, '/app', { written }).modules['chunks/server.js']?.length,
	{
		setup: () => {
			const dir = path.join(OUT, 'server');
			fs.mkdirSync(path.join(dir, 'chunks'), { recursive: true });
			const bundle = server_chunk(10000);
			const chunk = bundle['chunks/server.js'] as { code: string };
			fs.writeFileSync(path.join(dir, 'chunks/server.js'), chunk.code);
			return { dir, bundle, written: build_module_map(bundle, '/app').map };
		}
	}
);

bench(
	"closeBundle's module map over 10000 modules, a chunk rewritten after writeBundle (made again)",
	({ dir, bundle }) => module_map_on_disk(dir, bundle, '/app').modules['chunks/server.js']?.length,
	{
		setup: () => {
			const dir = path.join(OUT, 'rewritten');
			fs.mkdirSync(path.join(dir, 'chunks'), { recursive: true });
			const bundle = server_chunk(10000);
			const chunk = bundle['chunks/server.js'] as { code: string };
			fs.writeFileSync(path.join(dir, 'chunks/server.js'), `// rewritten\n${chunk.code}`);
			return { dir, bundle };
		}
	}
);
