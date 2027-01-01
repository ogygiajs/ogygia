import { beforeAll, expect, test } from 'vitest';
import {
	create_deferred,
	LATE,
	loaded,
	prepare_spa_document,
	runtime_session,
	seed_the_page,
	Sent,
	SENT,
	stream
} from './_streamed-class.ts';

beforeAll(() => seed_the_page());

test('a streamed value of the page a navigation swapped out loads nothing for the page on screen, is never decoded and says nothing, not even a dev warning: the stream is its own document’s page’s (#2326)', async () => {
	const said: unknown[] = [];
	const error = console.error;
	const warn = console.warn;
	console.error = (...args: unknown[]) => void said.push(...args);
	console.warn = (...args: unknown[]) => void said.push(...args);
	try {
		prepare_spa_document(runtime_session.next_visit());
		stream(8, { stamp: new Sent('late') }, SENT, LATE);
		const value = await create_deferred(8).then(
			(v) => ({ decoded: v }),
			(e: unknown) => ({ unresolved: (e as { code?: string }).code })
		);
		await new Promise((r) => setTimeout(r, 50));
		expect(loaded, 'nothing loaded for the page on screen').not.toContain('test/streamed-late');
		expect(value, 'never decoded: its page is gone').toEqual({
			unresolved: 'page_promise_unresolved'
		});
		expect(said.map(String), 'nothing said, not even a dev warning').toEqual([]);
	} finally {
		console.error = error;
		console.warn = warn;
	}
});
