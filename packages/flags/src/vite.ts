/**
 * `@ogygia/flags/vite`: `flags()`, listed beside `ogygia()` (§4.3). It marks `defineFlags` as a
 * definer, turns views on (§2.6), serves the members module, writes the inventory and fails a build
 * that reads flags in prerendered code. In dev, the members module carries the committed catalog
 * snapshot, so the first members load checks the split against it (§17.4). No options, no modes, no
 * vendor call.
 *
 * @packageDocumentation
 */
import fs from 'node:fs';
import path from 'node:path';
import { definePlugin, type OgygiaPlugin } from '@ogygia/compiler/vite';
import { declaring_modules, facts_of, inventory_of, members_code } from './analysis.ts';
import { line } from './messages.ts';
import { INVENTORY_FILE, MEMBERS_KEY, MEMBERS_MODULE } from './members-id.ts';

const RESOLVED = `\0${MEMBERS_MODULE}`;
/** What a module that defines an instance gains: the members module's import, where the instance
 *  finds it (`MEMBERS_KEY`). Appended, so the module's lines and its map stay as they were. */
const REGISTER = `globalThis[Symbol.for(${JSON.stringify(MEMBERS_KEY)})] = () => import(${JSON.stringify(MEMBERS_MODULE)});`;
/** The committed catalog snapshot (`checkSplit`'s), under the app's root: dev checks the split
 *  against it once per dev-server start (§17.4). */
const SNAPSHOT_FILE = 'flags.catalog.json';

/** The flags plugin. */
export function flags(): OgygiaPlugin {
	let root = process.cwd();
	let routes = path.join(root, 'src', 'routes');
	let dev = false;
	const plugin = definePlugin({
		name: '@ogygia/flags',
		build(b) {
			root = b.root;
			routes = b.routesDir;
			dev = b.dev;
			b.definers('@ogygia/flags', ['defineFlags']);
			// exposures carry the browser's view id on the fetches its runtime makes (§2.6, §15.1)
			b.views();
		}
	});
	const src = () => path.join(root, 'src');
	return Object.assign(plugin, {
		resolveId(id: string) {
			return id === MEMBERS_MODULE ? RESOLVED : null;
		},
		load(id: string) {
			if (id !== RESOLVED) return null;
			const list = declaring_modules(src());
			for (const m of list)
				if (m.facts.top_level_catalog)
					throw new Error(
						line('flags_catalog_in_declaration', { modules: path.relative(root, m.file) })
					);
			write_inventory(root, routes, src());
			return members_code(
				root,
				list.map((m) => m.file),
				dev ? read_snapshot(root) : undefined
			);
		},
		transform(code: string, id: string, opts?: { ssr?: boolean }) {
			const file = id.split('?')[0]!;
			const route = file.startsWith(routes) && /\+(?:page|layout)(?:\.server)?\.[tj]s$/.test(file);
			const defining = opts?.ssr === true && code.includes('defineFlags');
			if (!route && !defining) return null;
			const f = facts_of(code);
			if (route && f.prerendered && f.reads.length)
				throw new Error(
					line('flags_read_while_prerendering', { where: path.relative(root, file) })
				);
			// The members module's import goes in the app's code, which Vite compiles: the package
			// never imports a virtual module, so Node can load it outside Vite (`ssr.external`).
			if (!defining || !f.defines) return null;
			return { code: `${code}\n${REGISTER}\n`, map: null };
		},
		configureServer(server: {
			watcher: { on(ev: string, fn: (file: string) => void): void };
			moduleGraph: { getModuleById(id: string): unknown; invalidateModule(m: unknown): void };
		}) {
			const again = (file: string) => {
				if (!file.startsWith(src())) return;
				const m = server.moduleGraph.getModuleById(RESOLVED);
				if (m) server.moduleGraph.invalidateModule(m);
			};
			server.watcher.on('add', again);
			server.watcher.on('unlink', again);
		}
	}) as OgygiaPlugin;
}

function write_inventory(root: string, routes: string, src: string): void {
	const file = path.join(root, INVENTORY_FILE);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, `${JSON.stringify(inventory_of(root, routes, src), null, '\t')}\n`);
}

/** The committed snapshot's text, parsed to check it is JSON; undefined when the app has none. */
function read_snapshot(root: string): unknown {
	const file = path.join(root, SNAPSHOT_FILE);
	if (!fs.existsSync(file)) return undefined;
	return JSON.parse(fs.readFileSync(file, 'utf8'));
}
