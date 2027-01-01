import { beforeAll, expect, test } from 'vitest';
import {
	create_deferred,
	let_slow_load,
	loaded,
	prepare_spa_document,
	runtime_session,
	seed_the_page,
	Sent,
	SENT,
	SLOW,
	stream
} from './_streamed-class.ts';

beforeAll(() => seed_the_page());

test('a streamed value whose page a navigation swaps out while its class loads is never decoded and says nothing: it settles unresolved once the load ends (#2326)', async () => {
	const said: unknown[] = [];
	const error = console.error;
	const warn = console.warn;
	console.error = (...args: unknown[]) => void said.push(...args);
	console.warn = (...args: unknown[]) => void said.push(...args);
	try {
		stream(9, { stamp: new Sent('slow') }, SENT, SLOW);
		const value = create_deferred(9).then(
			(v) => ({ decoded: v }),
			(e: unknown) => ({ unresolved: (e as { code?: string }).code })
		);
		await expect.poll(() => loaded).toContain('test/streamed-slow');
		prepare_spa_document(runtime_session.next_visit());
		let_slow_load();
		expect(await value, 'never decoded: its page ended while its class loaded').toEqual({
			unresolved: 'page_promise_unresolved'
		});
		await new Promise((r) => setTimeout(r, 50));
		expect(said.map(String), 'nothing said, not even a dev warning').toEqual([]);
	} finally {
		console.error = error;
		console.warn = warn;
	}
});
