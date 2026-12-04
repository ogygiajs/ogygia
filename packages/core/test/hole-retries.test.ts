// A page's failed holes wait for one try together (runtime/hole-retries.ts, #2371).
import { describe, expect, it } from 'vitest';
import { policy, rootLife } from '@ogygia/machine';
import { HoleRetries } from '../src/runtime/hole-retries.ts';

const rule = policy({
	attempts: 3,
	backoff: [20, 60],
	jitter: 0,
	deadline: Infinity,
	budget: { share: 0.2, floor: 2, window: 60_000 }
});
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

function waiting(retries: HoleRetries, together: boolean, at_least = 0) {
	const stop = new AbortController();
	const said: boolean[] = [];
	void retries.wait(together, at_least, stop.signal).then((go) => said.push(go));
	return { said, stop };
}

describe('the retries of a page', () => {
	it("gives the page's try to the hole that failed first, and the rest wait for its answer", async () => {
		const retries = new HoleRetries(rule, rootLife());
		const [a, b] = [waiting(retries, false), waiting(retries, false)];
		await pause(40);
		expect([a.said, b.said]).toEqual([[true], []]);
		retries.answered();
		await pause(0);
		expect(b.said).toEqual([true]);
	});

	it('lets every hole that rides a batch go on the one try, as one batch', async () => {
		const retries = new HoleRetries(rule, rootLife());
		const holes = [waiting(retries, true), waiting(retries, true), waiting(retries, false)];
		await pause(40);
		expect(holes.map((h) => h.said)).toEqual([[true], [true], []]);
	});

	it("never gives the page's try to a hole that stopped waiting", async () => {
		const retries = new HoleRetries(rule, rootLife());
		const [gone, still] = [waiting(retries, false), waiting(retries, false)];
		gone.stop.abort();
		await pause(40);
		expect([gone.said, still.said]).toEqual([[false], [true]]);
	});

	it("gives every waiting hole up once the policy's tries are spent", async () => {
		const retries = new HoleRetries(rule, rootLife());
		const first = waiting(retries, false);
		const other = waiting(retries, false);
		await pause(40);
		const again = waiting(retries, false);
		await pause(250);
		expect([first.said, other.said, again.said]).toEqual([[true], [true], [false]]);
	});

	it('waits at least what the server asked', async () => {
		const retries = new HoleRetries(rule, rootLife());
		const hole = waiting(retries, true, 80);
		await pause(40);
		expect(hole.said).toEqual([]);
		await pause(100);
		expect(hole.said).toEqual([true]);
	});

	it('lets its waiting holes ask when the page ends: the next page has its own retries', async () => {
		const page = rootLife();
		const retries = new HoleRetries(rule, page);
		const hole = waiting(retries, false);
		page.close();
		await pause(0);
		expect(hole.said).toEqual([true]);
	});
});
