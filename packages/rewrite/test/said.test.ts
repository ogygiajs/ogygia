import { expect, test } from 'vitest';
import { Saying } from '../src/said.ts';

test('a saying settles only once every print started before it has settled, a failed one too', async () => {
	const saying = new Saying();
	let finish!: () => void;
	let done = false;
	saying.add(new Promise<void>((r) => (finish = r)).then(() => void (done = true)));
	saying.add(Promise.reject(new Error('the console is gone')));
	const settled = saying.settled().then(() => done);
	await new Promise((r) => setTimeout(r, 10));
	finish();
	expect(await settled).toBe(true);
});

test('a saying with nothing started is settled', async () => {
	await expect(new Saying().settled()).resolves.toBeUndefined();
});
