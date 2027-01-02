// A page that shows a flag's payload is for the visitors with that payload: through core's real
// handle, with the page store and a flags instance as the vary owner.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { defineAdapter, defineFlags, stored } from '@ogygia/flags';
import { READ } from '@ogygia/core/server';
import { memory } from '../src/backends/memory.ts';
import { postrender } from '../src/postrender.ts';
import { app, html_page, type App } from './harness.ts';

const idle = async (n = 5) => {
	for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};

const text = {
	'~standard': {
		version: 1 as const,
		vendor: 'test',
		validate: (value: unknown) => ({ value: String(value) })
	}
};

/** A vendor that gives every visitor `bold`, and one with a `title` cookie a payload of their own. */
const vendor = defineAdapter({
	name: 'vendor',
	cookies: ['title'],
	decide: {
		local: true,
		needs: 'none',
		handles: { prefix: 'v-' },
		run: (queries, _ctx, io) => {
			const value = io.cookie('title');
			const answer = { variant: 'bold', ...(value === undefined ? {} : { value }) };
			return Object.fromEntries(queries.map((q) => [q.name, answer]));
		}
	}
});

const MEMBERS = Symbol.for('ogygia.flags-members');
const shared = globalThis as Record<symbol, unknown>;
beforeEach(() => {
	shared[MEMBERS] = async () => ({ modules: {} });
});
afterEach(() => {
	delete shared[MEMBERS];
});

let made = 0;
function declared() {
	const flags = defineFlags({ id: `payload-${made++}`, adapters: [vendor] });
	const hero = flags.flag(
		'v-hero',
		{ control: 50, bold: 50 },
		{ value: text, fallback: 'everyone' }
	);
	return { flags, hero };
}
type Declared = ReturnType<typeof declared>;

/** Every way a page reads a payload. */
const READS: Record<string, (d: Declared, event: RequestEvent) => Promise<unknown>> = {
	'flags.read of withValue': async ({ flags, hero }, event) =>
		(await flags.read(event, { hero: hero.withValue })).hero.value,
	'withValue read on its own': async ({ hero }, event) =>
		(await hero.withValue[READ](event as never)).value,
	'flags.decisions of the flag': async ({ flags, hero }, event) =>
		(await flags.decisions(event, { hero })).hero.value
};

/** The store's app, whose one page is the payload `read` gives. */
function payload_app(read: (d: Declared, event: RequestEvent) => Promise<unknown>): App {
	const d = declared();
	return app(
		{
			postrender: postrender({ backend: memory({ maxBytes: 1 << 20 }) }),
			vary: { owners: [d.flags.owner as never] }
		},
		async (event) => html_page(String(await read(d, event as unknown as RequestEvent)))
	);
}

/** What each visitor in turn is served: their browser's number, and their own payload if any. */
async function served(a: App, visitors: readonly [number, string?][]): Promise<string[]> {
	const out: string[] = [];
	for (const [n, title] of visitors) {
		const cookie = `og-vid=browser-000${n}${title === undefined ? '' : `; title=${title}`}`;
		const { body } = await a.serve('/p', { headers: { cookie } });
		out.push(/<body>(.*)<\/body>/.exec(body)![1]!);
		await idle();
	}
	return out;
}

describe("a stored page that shows a flag's payload", () => {
	for (const [name, read] of Object.entries(READS)) {
		it(`is not served to a visitor of the same variant with another payload: ${name}`, async () => {
			const first_the_default = payload_app(read);
			expect(await served(first_the_default, [[1], [2, 'ada'], [3, 'bob'], [4]])).toEqual([
				'everyone',
				'ada',
				'bob',
				'everyone'
			]);
			const first_a_payload = payload_app(read);
			expect(await served(first_a_payload, [[2, 'ada'], [1], [3, 'bob'], [4]])).toEqual([
				'ada',
				'everyone',
				'bob',
				'everyone'
			]);
		});

		it(`is served again to each visitor with the same payload: ${name}`, async () => {
			const a = payload_app(read);
			await served(a, [[1], [2, 'ada'], [3], [4, 'ada']]);
			expect(a.renders).toBe(2);
		});
	}
});

type Made = ReturnType<typeof defineFlags>;
const SPLIT = { control: 0, bold: 100 };

/** A vendor with an answer only for the visitors with a `title` cookie: the variant everyone else
 *  has, and a payload of their own. */
const vendor_of_some = defineAdapter({
	name: 'vendor',
	cookies: ['title'],
	decide: {
		local: true,
		needs: 'none',
		handles: { prefix: 'v-' },
		run: (queries, _ctx, io) => {
			const value = io.cookie('title');
			if (value === undefined) return {};
			return Object.fromEntries(
				queries.map((q) => [q.name, { variant: q.variants.at(-1)!, value }])
			);
		}
	}
});

/** Each kind of member a page can ask `flags.decisions()` for, with no schema for its payload. */
const KINDS: Record<string, (flags: Made) => () => unknown> = {
	'a flag with weights': (flags) => {
		const m = flags.flag('v-hero', SPLIT);
		return () => m;
	},
	'a boolean flag': (flags) => {
		const m = flags.flag('v-hero', 100);
		return () => m;
	},
	'an experiment': (flags) => {
		const m = flags.experiment('v-hero', { variants: SPLIT });
		return () => m;
	},
	'a sticky assignment': (flags) => () =>
		flags.assignment({ name: 'v-hero', variants: [{ id: 'bold', weight: 1 }] }),
	'an assignment that is not sticky': (flags) => () =>
		flags.assignment({ name: 'v-hero', sticky: false, variants: [{ id: 'bold', weight: 1 }] })
};

describe('a stored page that shows the payload of a decision', () => {
	for (const [kind, declare] of Object.entries(KINDS))
		it(`is not served to a returning visitor of the same variant with another payload: ${kind}`, async () => {
			const flags = defineFlags({
				id: `payload-${made++}`,
				adapters: [vendor_of_some, stored({ secret: 'test-secret' })]
			});
			const member = declare(flags);
			const a = app(
				{
					postrender: postrender({ backend: memory({ maxBytes: 1 << 20 }) }),
					vary: { owners: [flags.owner as never] }
				},
				async (event) => {
					const ds = await flags.decisions(event as never, { hero: member() as never });
					return html_page(String((ds as { hero: { value: unknown } }).hero.value));
				}
			);
			const visit = async (path: string, n: number, cookies: string) => {
				const cookie = `og-vid=browser-000${n}${cookies}`;
				const { response, body } = await a.serve(path, { headers: { cookie } });
				await idle();
				const entry = /og-a=[^;,]+/.exec(response.headers.get('set-cookie') ?? '')?.[0];
				return { shown: /<body>(.*)<\/body>/.exec(body)![1]!, back: entry ? `; ${entry}` : '' };
			};
			const { back } = await visit('/first', 1, '');
			const shown: string[] = [];
			for (const [n, title] of [[1], [2, 'ada'], [3, 'bob'], [1]] as [number, string?][])
				shown.push((await visit('/p', n, `${back}${title ? `; title=${title}` : ''}`)).shown);
			expect(shown).toEqual(['undefined', 'ada', 'bob', 'undefined']);
		});
});
