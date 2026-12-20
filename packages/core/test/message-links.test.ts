/**
 * Every coded throw the runtime makes carries a registered code and the link the messages contract
 * builds (contract/message-link.ts), never one spelled by hand (#2719): a hand-written link drifts
 * from the format, and nothing checks that its code has a page.
 */
import { describe, expect, it, vi } from 'vitest';
import { code_line, code_link } from '../src/contract/message-link.ts';
import { code_line as island_code_line } from '../src/messages/island.ts';
import { code_line as lazy_code_line } from '../src/runtime/lazy-link.ts';
import { code_link as machine_code_link } from '../../machine/src/messages.ts';
import { ERRORS } from '../src/messages/core.ts';
import { init } from '../src/runtime/lazy-link.ts';
import { L_SYNC_ATTRIBUTES } from '../src/runtime/boot-link-index.ts';
import { morph_sync_attributes } from '../src/runtime/reconcile.ts';
import { devalue } from '../src/runtime/devalue-lane.ts';
import { get_request_event } from '../src/region-server.browser.ts';
import { runtime_load_failed_script } from '../src/server/document-tail.ts';

const thrown = (fn: () => unknown): Error & { code?: string } => {
	try {
		fn();
	} catch (e) {
		return e as Error & { code?: string };
	}
	throw new Error('it did not throw');
};

describe('a coded throw carries its registered code and the contract’s link', () => {
	it('a lazy chunk run before the boot linked it', async () => {
		vi.resetModules();
		const unlinked = await import('../src/runtime/lazy-link.ts');
		const e = thrown(() => unlinked.boot_link());
		expect(e.message).toBe(code_line('slot_not_linked', { name: 'boot' }));
		expect(ERRORS).toHaveProperty('slot_not_linked');
	});

	it('a navigation that needs morph in a build without it', () => {
		const link: unknown[] = [];
		link[L_SYNC_ATTRIBUTES] = null;
		init(link as unknown as Parameters<typeof init>[0]);
		const e = thrown(() => morph_sync_attributes());
		expect(e.code).toBe('slot_not_linked');
		expect(e.message).toContain(code_link('slot_not_linked', { name: 'sync_attributes' }));
	});

	it('devalue read before its load', () => {
		const e = thrown(() => devalue());
		expect(e.code).toBe('devalue_not_loaded');
		expect(e.message).toContain(code_link('devalue_not_loaded'));
		expect(ERRORS).toHaveProperty('devalue_not_loaded');
	});

	it('the request event asked for in the browser', () => {
		const e = thrown(() => get_request_event());
		expect(e.code).toBe('request_event_server_only');
		expect(e.message).toContain(code_link('request_event_server_only'));
		expect(ERRORS).toHaveProperty('request_event_server_only');
	});

	it('the runtime script that failed to load says so in the console', () => {
		expect(runtime_load_failed_script).toBe(`console.error('${code_line('runtime_load_failed')}')`);
		expect(ERRORS).toHaveProperty('runtime_load_failed');
	});
});

describe('the island, lazy and machine copies of the builder are the contract’s, byte for byte', () => {
	const cases: ReadonlyArray<[string, unknown]> = [
		['slot_not_linked', { name: 'boot' }],
		['devalue_not_loaded', undefined],
		['runtime_load_failed', null],
		['island_hydrate_failed', 'not an object'],
		['x', { a: 'one two&three=four', empty: '', none: null, missing: undefined, zero: 0 }],
		['x', { only_null: null }],
		['x', { long: 'y'.repeat(400) }],
		['x', { 'é/ü': 'ñ#?' }],
		['x', {}]
	];
	for (const [code, a] of cases)
		it(`${code} ${JSON.stringify(a) ?? 'undefined'}`.slice(0, 80), () => {
			expect(island_code_line(code, a)).toBe(code_line(code, a));
			expect(lazy_code_line(code, a)).toBe(code_line(code, a));
			expect(machine_code_link(code, a)).toBe(code_link(code, a));
		});
});
