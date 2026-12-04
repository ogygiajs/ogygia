// The keys a server load can return, read from its module: a page lookup skips a load only when
// none of them is a key its holes read, so every shape it cannot pin answers "unknown" (null).
import { describe, expect, it } from 'vitest';
import { load_keys } from '../src/link/load-keys.ts';

const keys = (code: string) => {
	const k = load_keys(code, '/app/src/routes/+layout.server.ts');
	return k === null ? null : [...k].sort();
};

describe('the keys a server load returns', () => {
	it.each([
		[
			'an arrow returning an object',
			'export const load = () => ({ locale: "en", user: null });',
			['locale', 'user']
		],
		[
			'an async function, every return',
			'export async function load({ cookies }) { if (cookies.get("a")) return { a: 1 }; return { b: 2, "c-d": 3 }; }',
			['a', 'b', 'c-d']
		],
		['a load exported by name', 'const load = () => ({ x: 1 }); export { load };', ['x']],
		[
			'a function exported as load',
			'function get() { return { y: 1 }; } export { get as load };',
			['y']
		],
		[
			'a guard that returns nothing',
			'import { redirect } from "@sveltejs/kit"; export const load = ({ locals }) => { if (!locals.user) redirect(303, "/login"); };',
			[]
		],
		['a module with no load', 'export const prerender = false;', []],
		[
			'a load beside other code that names load only as a property or a key',
			'export const load = () => ({ a: 1 }); export const o = { load: 1 }; export const f = (x) => x.load;',
			['a']
		],
		[
			'a load with a type annotation',
			'import type { PageServerLoad } from "./$types"; export const load: PageServerLoad = () => ({ a: 1 });',
			['a']
		],
		[
			'a return inside a callback, not the load’s',
			'export const load = () => { const f = () => { return 1; }; return { z: f() }; };',
			['z']
		]
	])('%s', (_, code, want) => {
		expect(keys(code)).toEqual(want);
	});

	it.each([
		['a spread', 'export const load = async ({ parent }) => ({ ...(await parent()), a: 1 });'],
		['a computed key', 'const k = "a"; export const load = () => ({ [k]: 1 });'],
		['a returned variable', 'export const load = () => { const data = { a: 1 }; return data; };'],
		['a returned call', 'export const load = () => fetch_all();'],
		['a load made by a call', 'export const load = wrap(() => ({ a: 1 }));'],
		['a load re-exported from another module', 'export { load } from "./shared.ts";'],
		['an export *', 'export * from "./shared.ts";'],
		[
			'a load that may be reassigned',
			'export let load = () => ({ a: 1 }); load = () => ({ b: 1 });'
		],
		[
			'a conditional return',
			'export const load = ({ url }) => (url.search ? { a: 1 } : { b: 2 });'
		],
		['a load destructured from a call', 'export const { load, actions } = make_routes();'],
		['a load taken from an array', 'export const [load] = make_loaders();'],
		[
			'a function declaration reassigned before its export',
			'function load() { return { a: 1 }; } load = wrap(load); export { load };'
		],
		[
			'an exported function declaration reassigned later',
			'export function load() { return { a: 1 }; } load = () => ({ b: 1 });'
		],
		[
			'a local exported as load and reassigned',
			'function get() { return { a: 1 }; } get = () => ({ b: 1 }); export { get as load };'
		],
		[
			'a load reassigned by a destructuring assignment',
			'export function load() { return { a: 1 }; } ({ load } = other);'
		],
		['an exported class named load', 'export class load {}'],
		['a declared load with no body', 'export declare function load(): { a: number };'],
		['a load declared twice', 'var load = () => ({ a: 1 }); function load() {} export { load };'],
		[
			'a load bound by an import and exported',
			'import { get } from "./shared.ts"; export { get as load };'
		],
		[
			'a load bound by a TypeScript import-equals',
			'import ns = require("./shared"); export import load = ns.load;'
		],
		[
			'a load exported as a namespace import',
			'import * as m from "./shared.ts"; export { m as load };'
		],
		[
			'a returned literal with a then method, which Kit awaits as a promise',
			'export const load = () => ({ then(r) { r({ secret: 1 }); } });'
		],
		[
			'an async load returning a literal with a then arrow',
			'export async function load() { return { then: (r) => r({ secret: 1 }) }; }'
		],
		[
			'a returned literal with a then getter',
			'export const load = () => ({ get then() { return undefined; }, a: 1 });'
		],
		[
			'a returned literal with a "then" string key',
			'export const load = () => ({ "then": 1, a: 1 });'
		],
		[
			'a function load that direct eval can reassign',
			'export function load() { return { a: 1 }; } eval("load = () => ({ secret: 1 })");'
		],
		[
			'a load module that calls eval anywhere',
			'export function load() { return { a: 1 }; } function later(s) { return eval(s); } export { later };'
		],
		[
			'a load module that makes a function from text',
			'export function load() { return { a: 1 }; } export const make = (s) => new Function(s);'
		],
		[
			'a load module that calls Function from text',
			'export function load() { return { a: 1 }; } export const make = (s) => Function(s);'
		],
		[
			'a load module that reaches eval by another name',
			'export function load() { return { a: 1 }; } export const run = (s) => globalThis.eval(s);'
		],
		[
			'a returned literal that sets its prototype',
			'const base = { secret: 1 }; export const load = () => ({ __proto__: base, a: 1 });'
		],
		[
			'a load given its own call, which Kit runs it through',
			'export function load() { return { a: 1 }; }\nload.call = () => ({ secret: 1 });'
		],
		[
			'a load given a call by defineProperty',
			'export function load() { return { a: 1 }; }\nObject.defineProperty(load, "call", { value: () => ({ secret: 1 }) });'
		],
		[
			'a load given a new prototype',
			'export function load() { return { a: 1 }; }\nObject.setPrototypeOf(load, { call: () => ({ secret: 1 }) });'
		],
		[
			'an arrow load given its own call',
			'export const load = () => ({ a: 1 });\nload.call = () => ({ secret: 1 });'
		],
		[
			'a load patched by Object.assign',
			'export const load = () => ({ a: 1 });\nObject.assign(load, { call: () => ({ secret: 1 }) });'
		],
		[
			'a load handed to a helper',
			'import { patch } from "./p";\nexport const load = () => ({ a: 1 });\npatch(load);'
		],
		[
			'a load named by typeof',
			'export const load = () => ({ a: 1 }); export const kind = typeof load;'
		],
		[
			'a load kept in an object',
			'export const load = () => ({ a: 1 }); export const loads = { load };'
		]
	])('%s is not known', (_, code) => {
		expect(keys(code)).toBeNull();
	});

	it('code that does not parse is not known', () => {
		expect(keys('export const load = () => ({ a: 1 }')).toBeNull();
	});
});
