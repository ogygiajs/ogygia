// A sticky decision made after the answer's headers left (a hole in a batch POST renders after core
// built the batch's headers) cannot send what it would record. Core's `state_after_answer` says so,
// whichever way the decision records: an `og-a` entry or an adapter's `record` step.
import { afterEach, expect, test, vi } from 'vitest';
import { defineAdapter, defineFlags, stored } from '../src/index.ts';
import { testRequest } from '../src/testing.ts';

afterEach(() => vi.restoreAllMocks());

function recording_adapter() {
	return defineAdapter({
		name: 'experiences',
		cookies: ['app_exp.*'],
		decide: {
			local: true,
			needs: 'none',
			handles: { prefix: 'exp/' },
			run: (queries) =>
				Object.fromEntries(
					queries.map((q) => [q.name, { variant: q.variants[1]!, reason: 'split' }])
				)
		},
		record: {
			run: (d, io) => io.setCookie(`app_exp.${d.name.slice(4)}`, d.variant, { maxAge: 60 })
		}
	});
}

const sticky = (flags: ReturnType<typeof defineFlags>, name: string) =>
	flags.assignment({
		name,
		sticky: true,
		variants: [
			{ id: 'control', weight: 100 },
			{ id: 'treat', weight: 0 }
		]
	});

function warnings(): string[] {
	const said: string[] = [];
	vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => void said.push(a.join(' ')));
	return said;
}

test('a sticky assignment first read after the answer left, recorded only by an adapter record step, says state_after_answer', async () => {
	const said = warnings();
	const flags = defineFlags({ id: 'late-record-a', adapters: [recording_adapter()] });
	const t = testRequest(flags, { browser: 'browser-late-0001' });
	const lines = t.answer();
	const { d } = await flags.decisions(t.event, { d: sticky(flags, 'exp/hero') });
	expect(d.variant).toBe('treat');
	expect(lines['app_exp.hero']).toBeUndefined();
	expect(said.join('\n')).toMatch(/state_after_answer/);
});

test('a sticky assignment first read after the answer left, with stored() and no read before the answer, says state_after_answer', async () => {
	const said = warnings();
	const flags = defineFlags({
		id: 'late-record-b',
		adapters: [stored({ secret: 'late-record-secret' }), recording_adapter()]
	});
	const t = testRequest(flags, { browser: 'browser-late-0002' });
	const lines = t.answer();
	await flags.decisions(t.event, { d: sticky(flags, 'exp/hero') });
	expect(lines['og-a']).toBeUndefined();
	expect(said.join('\n')).toMatch(/state_after_answer/);
});

test('a sticky assignment read after the answer left, recorded only by an adapter record step, says state_after_answer even when another was read before it', async () => {
	const said = warnings();
	const flags = defineFlags({ id: 'late-record-c', adapters: [recording_adapter()] });
	const t = testRequest(flags, { browser: 'browser-late-0003' });
	await flags.decisions(t.event, { e: sticky(flags, 'exp/early') });
	t.answer();
	await flags.decisions(t.event, { d: sticky(flags, 'exp/hero') });
	expect(said.join('\n')).toMatch(/state_after_answer/);
});

test('a non-sticky assignment read after the answer left records nothing and says nothing', async () => {
	const said = warnings();
	const flags = defineFlags({ id: 'late-record-d', adapters: [recording_adapter()] });
	const t = testRequest(flags, { browser: 'browser-late-0004' });
	t.answer();
	await flags.decisions(t.event, {
		d: flags.assignment({
			name: 'exp/quiet',
			sticky: false,
			variants: [
				{ id: 'control', weight: 100 },
				{ id: 'treat', weight: 0 }
			]
		})
	});
	expect(said.join('\n')).not.toMatch(/state_after_answer/);
});
