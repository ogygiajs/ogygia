/**
 * The rules (#313) never ship: a production build of the runtime (the boot with the router) and of
 * the server's response path carries none of them, while a build made with them on (`OGYGIA_RULES=1`
 * → `__OGYGIA_RULES__`, the e2e suites') carries every one. Built for real with rolldown, the
 * bundler the app's build uses, at the defines the plugin sets.
 */
import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { brotliCompressSync } from 'node:zlib';
import { rolldown } from 'rolldown';
import { dedent } from '../src/contract/dedent.ts';
import { core_macros } from '../macros.config.ts';
import { feature_code } from './_boot-bundle.ts';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const RUNTIME_RULES = [
	'rule_region_mounted_twice',
	'rule_address_bar_drift',
	'rule_old_page_open',
	'rule_failure_uncoded',
	'rule_turns_counted',
	// (the scheduler's own check, beside its code: ../src/runtime/schedule.ts)
	'pending turn(s) and holds',
	// (the lakes feature's note, behind its own `RULES` guard: ../src/runtime/lakes.ts)
	'lake(s) and found',
	'__ogygia_rules'
];
/** What the server's rules say (their codes are in the server's message table, which ships with
 *  every server build: what must not ship is the checks). */
const SERVER_RULES = ['still open after their response ended'];

/** One production bundle of `entry` (its code), with the rules on or off. */
async function build(entry: string, rules: boolean): Promise<string> {
	const dir = mkdtempSync(join(tmpdir(), 'og-rules-'));
	const file = join(dir, 'entry.mjs');
	writeFileSync(file, entry);
	const bundle = await rolldown({
		input: file,
		external: [/^svelte(\/|$)/, /^\$app\//, 'esm-env', /\.svelte$/, /^node:/],
		// core's source as core's build compiles it (its `$rules` functions behind the rules gate), its
		// boot with the router and the lakes
		plugins: [core_macros(), feature_code(SRC, ['router', 'lakes'])],
		transform: {
			define: {
				'import.meta.env.DEV': 'false',
				'import.meta.env.MODE': '"production"',
				__OGYGIA_DEVTOOLS__: 'false',
				__OGYGIA_RULES__: String(rules)
			}
		},
		logLevel: 'silent'
	});
	const { output } = await bundle.generate({ format: 'esm', minify: true });
	await bundle.close();
	return output.map((o) => ('code' in o ? o.code : '')).join('\n');
}

const RUNTIME_ENTRY = `${dedent`
	import { boot } from ${JSON.stringify(`${SRC}runtime/core.ts`)};
	boot();
`}\n`;
// The response path, and the checks installed as the handle installs them (hooks.ts: its `RULES`
// guard, word for word; the handle itself reads virtual modules a bare build cannot resolve).
const SERVER_ENTRY = `${dedent`
	export { own_response } from ${JSON.stringify(`${SRC}plugin/request-scope.ts`)};
	export { flights } from '@ogygia/machine';
	import { install_server_rules } from ${JSON.stringify(`${SRC}server/rules.ts`)};
	const RULES = import.meta.env?.DEV || (typeof __OGYGIA_RULES__ !== 'undefined' ? __OGYGIA_RULES__ : false);
	if (RULES) install_server_rules();
`}\n`;

describe('rules never ship in a production build', () => {
	it('the runtime boot with its router: none of them off, every one on', async () => {
		const off = await build(RUNTIME_ENTRY, false);
		const on = await build(RUNTIME_ENTRY, true);
		for (const code of RUNTIME_RULES) {
			expect(off, code).not.toContain(code);
			expect(on, code).toContain(code);
		}
		// what they would cost a visitor, and do not
		const brotli = (s: string) => brotliCompressSync(Buffer.from(s)).length;
		expect(brotli(on)).toBeGreaterThan(brotli(off));
	}, 60_000);

	it("the server's response path: none of them off, every one on", async () => {
		const off = await build(SERVER_ENTRY, false);
		const on = await build(SERVER_ENTRY, true);
		for (const check of SERVER_RULES) {
			expect(off, check).not.toContain(check);
			expect(on, check).toContain(check);
		}
		// on, the response path notes each response's end for them too
		expect(off.length).toBeLessThan(on.length);
		expect(on).not.toBe(off);
	}, 60_000);

	it('the handle installs the server rules behind the very guard this build checks', () => {
		const handle = readFileSync(`${SRC}hooks.ts`, 'utf8').replace(/\n\t+/g, ' ');
		expect(handle).toContain(
			"const RULES = import.meta.env?.DEV || (typeof __OGYGIA_RULES__ !== 'undefined' ? __OGYGIA_RULES__ : false);\nif (RULES) install_server_rules();"
		);
	});
});

// Buggify points (@ogygia/machine `buggify`): the rare branches a simulated run takes on purpose.
// Each sits behind the rules gate, so a production build carries no call and no point's name.
const RUNTIME_POINTS = [
	'flights.not-kept',
	'flights.evicted-early',
	'import-again.entry-missed',
	'hole.fetch-lost',
	'hole.answer-later',
	'batch.part-lost',
	'batch.fetch-fails',
	'batch.refused',
	'batch.body-breaks',
	'batch.body-stalls',
	'router.build-throws',
	'router.commit-throws'
];
// (the router's batch reader is a chunk the boot loads on use: named here so the build holds it)
const RUNTIME_POINTS_ENTRY = `${RUNTIME_ENTRY}${dedent`
	export { streamFrames } from ${JSON.stringify(`${SRC}runtime/frame-nav.ts`)};
	export { navigate } from ${JSON.stringify(`${SRC}runtime/router-nav.ts`)};
`}\n`;
const SERVER_POINTS = [
	'flights.not-kept',
	'flights.evicted-early',
	'outbox.reply-lost',
	'federation.doc-stale',
	'postrender.store-down',
	'render.cut'
];
// (by path: a bare name does not resolve from the entry's temporary folder)
const SERVER_POINTS_ENTRY = `${SERVER_ENTRY}${dedent`
	export { outbox } from ${JSON.stringify(`${SRC}../../machine/src/outbox.ts`)};
	export { PeerHandle } from ${JSON.stringify(`${SRC}../../federation/src/peer.ts`)};
	export { store_get } from ${JSON.stringify(`${SRC}../../postrender/src/registry.ts`)};
	export { cut_render } from ${JSON.stringify(`${SRC}server/personal-response.ts`)};
`}\n`;

describe('buggify points never ship in a production build', () => {
	it('the runtime boot: none of them off, every one on', async () => {
		const off = await build(RUNTIME_POINTS_ENTRY, false);
		const on = await build(RUNTIME_POINTS_ENTRY, true);
		for (const point of RUNTIME_POINTS) {
			expect(off, point).not.toContain(point);
			expect(on, point).toContain(point);
		}
	}, 60_000);

	it("the server's response path, with an outbox and a federation peer: none off, every one on", async () => {
		const off = await build(SERVER_POINTS_ENTRY, false);
		const on = await build(SERVER_POINTS_ENTRY, true);
		for (const point of SERVER_POINTS) {
			expect(off, point).not.toContain(point);
			expect(on, point).toContain(point);
		}
		// (nor the platform hooks they ask)
		expect(off).not.toContain('buggify');
		expect(off).not.toContain('noted');
	}, 60_000);
});

const MACHINE = `${SRC}../../machine/src/`;
const MACHINE_CHECKS: Record<string, RegExp> = {
	onRaise: /["'`]onRaise["'`]/,
	priority: /a number \(higher is sooner\)/,
	'cache set() keep': /a time in ms of 0 or more["'`]/,
	'cache set() stamp': /given only to a cache made with a world/,
	'slot name': /a name that starts with/,
	'slot name version': /a name with no version in it/,
	'slot version': /["'`]slot version["'`]/,
	'outbox send': /["'`]send["'`]/
};
const MACHINE_ENTRY = `${dedent`
	export { Flight, priority_of } from ${JSON.stringify(`${MACHINE}flight.ts`)};
	export { trusted_cache } from ${JSON.stringify(`${MACHINE}cache.ts`)};
	export { scope } from ${JSON.stringify(`${MACHINE}scope.ts`)};
	export { slot } from ${JSON.stringify(`${MACHINE}slot.ts`)};
	export { outbox } from ${JSON.stringify(`${MACHINE}outbox.ts`)};
`}\n`;

describe("machine's argument checks never ship in a production build", () => {
	it('a flight, a cache, a scope, a slot and an outbox: none of them off, every one on', async () => {
		const off = await build(MACHINE_ENTRY, false);
		const on = await build(MACHINE_ENTRY, true);
		for (const [check, words] of Object.entries(MACHINE_CHECKS)) {
			expect(off, check).not.toMatch(words);
			expect(on, check).toMatch(words);
		}
	}, 60_000);
});

/** `code` with its `esm-env` import made the production constants, so it runs from a temporary
 *  folder (where a bare name does not resolve). */
function runnable(code: string): string {
	return code.replace(
		/import\s*\{([^}]*)\}\s*from\s*["']esm-env["'];?/,
		(_, names: string) =>
			`const {${names.replaceAll(' as ', ': ')}} = { BROWSER: false, DEV: false, NODE: true };`
	);
}

describe('a time a timer cannot hold is refused in every build', () => {
	it('a production build of scope() still throws machine_bad_time for every() and timeout()', async () => {
		const off = await build(
			`export { scope } from ${JSON.stringify(`${MACHINE}scope.ts`)};\n`,
			false
		);
		const file = join(mkdtempSync(join(tmpdir(), 'og-times-')), 'scope.mjs');
		writeFileSync(file, runnable(off));
		const { scope } = (await import(pathToFileURL(file).href)) as typeof import('@ogygia/machine');
		const s = scope();
		try {
			for (const bad of [Number.NaN, Infinity, 2 ** 31, -1]) {
				expect(() => s.timeout(() => {}, bad), `timeout ${bad}`).toThrow(
					expect.objectContaining({ code: 'machine_bad_time' })
				);
				expect(() => s.every(() => {}, bad), `every ${bad}`).toThrow(
					expect.objectContaining({ code: 'machine_bad_time' })
				);
			}
		} finally {
			s.close();
		}
	}, 60_000);
});
