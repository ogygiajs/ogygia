// `ofrep()` (§4.2, §6.4): one bulk POST per chain, and with `poll`, `changes` by conditional bulk
// fetches until its owner closes.
import { expect, test, vi } from 'vitest';
import { scope } from '@ogygia/machine';
import { defineFlags } from '../src/index.ts';
import { ofrep } from '../src/ofrep.ts';
import { testRequest } from '../src/testing.ts';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json', ...headers }
	});

test('an endpoint that answers 500 with a flags body is not read: the flag falls to its floor and flags_adapter_failed is said', async () => {
	const fetch = async () => json({ flags: [{ key: 'a', value: true, reason: 'STATIC' }] }, 500);
	const flags = defineFlags({
		id: 'ofrep-500',
		adapters: [ofrep({ url: 'https://flags.example.com', fetch })]
	});
	const a = flags.flag('a');
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	try {
		const t = testRequest(flags, { browser: 'browser-1' });
		expect((await flags.read(t.event, { a })).a).toBe(false);
		await t.end();
		expect(warn.mock.calls.flat().join(' ')).toMatch(/"ofrep"[\s\S]*flags_adapter_failed/);
	} finally {
		warn.mockRestore();
	}
});

test('a polling adapter asks again after its interval, names the flags whose answer changed, and stops when its owner closes', async () => {
	const answers = [
		{
			flags: [
				{ key: 'a', value: true },
				{ key: 'b', value: 'x' }
			]
		},
		{
			flags: [
				{ key: 'a', value: false },
				{ key: 'b', value: 'x' }
			]
		}
	];
	let asked = 0;
	const fetch = async () => json(answers[Math.min(asked++, answers.length - 1)]);
	const adapter = ofrep({ url: 'https://flags.example.com', fetch, poll: 5 }) as unknown as {
		changes: { watch(owner: ReturnType<typeof scope>): AsyncIterable<readonly string[]> };
	};
	const owner = scope();
	const seen: (readonly string[])[] = [];
	for await (const names of adapter.changes.watch(owner)) {
		seen.push(names);
		owner.close();
	}
	expect(seen).toEqual([['a']]);
	expect(asked).toBe(2);
});
