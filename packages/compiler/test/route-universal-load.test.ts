import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { route_reader, route_server_nodes } from '../src/kit.ts';
import { memory_fs } from '../src/fs.ts';

const ROUTES = path.resolve('/app/src/routes');

/** Whether the build says a universal load can change `/`'s page.data, with `+page.ts` as `src`. */
function universal(src: string): boolean | undefined {
	const files = memory_fs({
		[path.join(ROUTES, '+page.svelte')]: '<h1>home</h1>',
		[path.join(ROUTES, '+page.ts')]: src
	});
	const routes = route_server_nodes(route_reader(files), ROUTES);
	return routes.find((r) => r.id === '/')?.universal;
}

describe('a universal module that can export load, in any form, can change its page.data', () => {
	it.each([
		['export const load', 'export const load = () => ({ x: 1 });'],
		['export function load', 'export async function load() { return { x: 1 }; }'],
		['load destructured from an object', 'export const { load } = make();'],
		['load destructured from an array', 'export const [load] = make();'],
		['load renamed out of a destructure', 'export const { make: load } = kit();'],
		['an escaped name in a specifier', 'const f = () => ({});\nexport { f as l\\u006fad };'],
		['an escaped name in a declaration', 'export const l\\u006fad = () => ({});'],
		['a string name in a specifier', 'const f = () => ({});\nexport { f as "load" };'],
		['a re-export by name', "export { load } from '$lib/load';"],
		['a re-export of everything', "export * from '$lib/load';"],
		['an import-equals export', "export import load = require('./load');"],
		['an export assignment', 'export = { load: () => ({}) };'],
		['a module that does not parse', 'export const load = (;']
	])('%s', (_, src) => {
		expect(universal(src)).toBe(true);
	});

	it.each([
		['page options only', 'export const csr = false;\nexport const prerender = true;'],
		['another name that holds load', 'export const loader = 1;\nexport const reload = 2;'],
		['a default export', 'export default { x: 1 };'],
		['a type named load', 'export type load = { x: 1 };']
	])('%s: no universal load', (_, src) => {
		expect(universal(src)).toBe(false);
	});
});
