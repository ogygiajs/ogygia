// A page's failed holes wait for one try together (runtime/hole-retries.ts, #2371), on a fake clock.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { policy, rootLife } from '@ogygia/machine';
import type { Policy } from '@ogygia/machine';
import { HoleRetries } from '../src/runtime/hole-retries.ts';
import { stream } from '../src/policies.ts';

const rule = policy({
	attempts: 3,
	backoff: [20, 60],
	jitter: 0,
	deadline: Infinity,
	budget: { share: 0.2, floor: 2, window: 60_000 }
});

beforeEach(() => {
	vi.useFakeTimers({
		toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date']
	});
});
afterEach(() => {
	vi.useRealTimers();
});

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

function waiting(retries: HoleRetries, together: boolean, at_least = 0) {
	const hole = {};
	const stop = new AbortController();
	const said: boolean[] = [];
	const at: number[] = [];
	void retries.wait(hole, together, at_least, stop.signal).then((go) => {
		said.push(go);
		at.push(performance.now());
	});
	return { hole, said, at, stop };
}

function page(p: Policy = rule) {
	const life = rootLife();
	return { life, retries: new HoleRetries(p, life) };
}

describe('the retries of a page', () => {
	it("gives the page's try to the hole that failed first, and the rest wait for its answer however slow", async () => {
		const { retries } = page();
		const [a, b] = [waiting(retries, false), waiting(retries, false)];
		await pass(20);
		expect([a.said, b.said]).toEqual([[true], []]);
		await pass(5_000);
		expect(b.said).toEqual([]);
		retries.answered(a.hole);
		await pass(0);
		expect(b.said).toEqual([true]);
	});

	it('lets every hole that rides a batch go on the one try, as one batch', async () => {
		const { retries } = page();
		const holes = [waiting(retries, true), waiting(retries, true), waiting(retries, false)];
		await pass(20);
		expect(holes.map((h) => h.said)).toEqual([[true], [true], []]);
	});

	it("never gives the page's try to a hole that stopped waiting", async () => {
		const { retries } = page();
		const [gone, still] = [waiting(retries, false), waiting(retries, false)];
		gone.stop.abort();
		await pass(20);
		expect([gone.said, still.said]).toEqual([[false], [true]]);
	});

	it('lets a hole that stopped waiting before it asked go at once, and makes no try for it', async () => {
		const { retries } = page();
		const stop = new AbortController();
		stop.abort();
		const said: boolean[] = [];
		void retries.wait({}, false, 0, stop.signal).then((go) => said.push(go));
		await pass(0);
		expect(said).toEqual([false]);
		const next = waiting(retries, false);
		await pass(20);
		expect(next.said, 'the page was calm: its next hole waits only its own backoff').toEqual([
			true
		]);
	});

	it("waits the next backoff once the page's try failed, and gives every waiting hole up once the policy's tries are spent", async () => {
		const { retries } = page();
		const first = waiting(retries, false);
		const other = waiting(retries, false);
		await pass(20);
		expect(first.said).toEqual([true]);
		const again = waiting(retries, false);
		retries.failed(first.hole);
		await pass(59);
		expect(other.said).toEqual([]);
		await pass(1);
		expect(other.said).toEqual([true]);
		retries.failed(other.hole);
		await pass(0);
		expect(again.said).toEqual([false]);
	});

	it("counts the page's try as failed when its hole fails and waits again, so the next try is due at the backoff, not the deadline", async () => {
		const { retries } = page();
		const first = waiting(retries, false);
		const other = waiting(retries, false);
		await pass(20);
		expect(first.said).toEqual([true]);
		const said: boolean[] = [];
		void retries
			.wait(first.hole, false, 0, new AbortController().signal)
			.then((go) => said.push(go));
		await pass(59);
		expect(other.said).toEqual([]);
		await pass(1);
		expect(other.said, 'tried at the backoff after the failed try').toEqual([true]);
		expect(said, 'the failed hole waits its turn behind the one that failed first').toEqual([]);
	});

	it('counts a try out longer than the server may take for one region as failed', async () => {
		const { retries } = page();
		const [a, b] = [waiting(retries, false), waiting(retries, false)];
		await pass(20);
		expect(a.said).toEqual([true]);
		await pass(stream.deadline - 1);
		expect(b.said).toEqual([]);
		await pass(1 + 60);
		expect(b.said).toEqual([true]);
	});

	it('lets no one go on an answer to a hole the page did not send', async () => {
		const { retries } = page();
		const [a, b] = [waiting(retries, false), waiting(retries, false)];
		await pass(20);
		retries.answered({});
		retries.answered(b.hole);
		await pass(0);
		expect([a.said, b.said]).toEqual([[true], []]);
	});

	it('lets the waiting holes go at random moments within the spread once the page hears back', async () => {
		const { retries } = page(policy({ ...rule, backoff: [500, 1000], jitter: 0.5 }));
		const first = waiting(retries, false);
		await pass(500);
		expect(first.said).toEqual([true]);
		const rest = Array.from({ length: 8 }, () => waiting(retries, false));
		const heard = performance.now();
		retries.answered(first.hole);
		await pass(250);
		const at = rest.flatMap((h) => h.at.map((t) => t - heard));
		expect(at).toHaveLength(8);
		expect(Math.max(...at)).toBeLessThanOrEqual(250);
		expect(new Set(at).size).toBeGreaterThan(1);
	});

	it('lets the waiting holes that ride a batch go at one moment once the page hears back, as one batch', async () => {
		const { retries } = page(policy({ ...rule, backoff: [500, 1000], jitter: 0.5 }));
		const first = waiting(retries, false);
		await pass(500);
		expect(first.said).toEqual([true]);
		const batch = Array.from({ length: 4 }, () => waiting(retries, true));
		retries.answered(first.hole);
		await pass(250);
		const at = batch.flatMap((h) => h.at);
		expect(at).toHaveLength(4);
		expect(new Set(at).size).toBe(1);
	});

	it("hands the page's try back when the hole it went to sends nothing, and tries the next hole at once, unspent", async () => {
		const { retries } = page();
		const [a, b, c] = [waiting(retries, false), waiting(retries, false), waiting(retries, false)];
		await pass(20);
		expect(a.said).toEqual([true]);
		retries.left(a.hole);
		await pass(0);
		expect(b.said).toEqual([true]);
		retries.left(b.hole);
		await pass(0);
		expect(c.said, 'a budget of two tries, none of them spent').toEqual([true]);
		retries.left(c.hole);
		await pass(stream.deadline);
		const d = waiting(retries, false);
		await pass(20);
		expect(d.said, 'the page is calm again, its tries all there').toEqual([true]);
	});

	it("counts the page's try as failed when one of its holes sent and failed, though the others sent nothing", async () => {
		const { retries } = page();
		const [a, b, after] = [waiting(retries, true), waiting(retries, true), waiting(retries, false)];
		await pass(20);
		expect([a.said, b.said]).toEqual([[true], [true]]);
		retries.failed(a.hole);
		retries.left(b.hole);
		await pass(59);
		expect(after.said).toEqual([]);
		await pass(1);
		expect(after.said).toEqual([true]);
	});

	it('waits at least what the server asked', async () => {
		const { retries } = page();
		const hole = waiting(retries, true, 80);
		await pass(79);
		expect(hole.said).toEqual([]);
		await pass(1);
		expect(hole.said).toEqual([true]);
	});

	it('lets its waiting holes ask when the page ends, and a wait on an ended page settles at once', async () => {
		const { life, retries } = page();
		const hole = waiting(retries, false);
		life.close();
		await pass(0);
		expect(hole.said).toEqual([true]);
		const late = waiting(retries, false);
		await pass(0);
		expect(late.said).toEqual([true]);
	});

	it('draws no random number when the policy has no jitter, from the first wait to the page hearing back', async () => {
		const random = vi.spyOn(Math, 'random');
		const { retries } = page();
		const first = waiting(retries, false, 80);
		await pass(79);
		expect(first.said).toEqual([]);
		await pass(1);
		expect(first.said).toEqual([true]);
		const rest = [waiting(retries, false), waiting(retries, true), waiting(retries, true)];
		const heard = performance.now();
		retries.answered(first.hole);
		await pass(0);
		expect(rest.flatMap((h) => h.at.map((t) => t - heard))).toEqual([0, 0, 0]);
		expect(random).not.toHaveBeenCalled();
		random.mockRestore();
	});
});
