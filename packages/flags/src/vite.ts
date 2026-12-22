/**
 * `@ogygia/flags/vite`: `flags()`, listed beside `ogygia()` (§4.3). It marks `defineFlags` as a
 * definer, serves the members module, writes the inventory and fails a build that reads flags in
 * prerendered code. No options, no modes, no vendor call.
 *
 * @packageDocumentation
 */
import fs from 'node:fs';
import path from 'node:path';
import { definePlugin, type OgygiaPlugin } from '@ogygia/compiler/vite';
import { declaring_modules, facts_of, inventory_of, members_code } from './analysis.ts';
import { line } from './messages.ts';
import { MEMBERS_MODULE } from './members-id.ts';

const RESOLVED = `\0${MEMBERS_MODULE}`;
/** Where the inventory is written, under the app's root. */
export const INVENTORY_FILE = 'node_modules/.ogygia/flags-inventory.json';

/** The flags plugin. */
export function flags(): OgygiaPlugin {
	let root = process.cwd();
	let routes = path.join(root, 'src', 'routes');
	const plugin = definePlugin({
		name: '@ogygia/flags',
		build(b) {
			root = b.root;
			routes = b.routesDir;
			b.definers('@ogygia/flags', ['defineFlags']);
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
				list.map((m) => m.file)
			);
		},
		transform(code: string, id: string) {
			const file = id.split('?')[0]!;
			if (!file.startsWith(routes) || !/\+(?:page|layout)(?:\.server)?\.[tj]s$/.test(file))
				return null;
			const f = facts_of(code);
			if (f.prerendered && f.reads.length)
				throw new Error(
					line('flags_read_while_prerendering', { where: path.relative(root, file) })
				);
			return null;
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
