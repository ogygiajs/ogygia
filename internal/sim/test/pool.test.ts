// A batch's worker processes run with the batch's own options, and the pool keeps each seed's
// result true to the seed when a worker dies (src/cli.ts).
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { batch_verdict, die_of, Pool, worker_args, type RunResult } from '../src/cli.ts';
import { died_line, idle_death } from '../src/watchdog.ts';

describe('a worker of the pool', () => {
	it('gets every option of the batch (a list of the options the pool knew of left out `--paths`, `--name` and `--peers`: a batch’s workers never went to the pages it named, and a federated batch ran its app alone)', () => {
		const batch = ['--paths', '/a,/b', '--app', 'apps/x', '--calm', '--name', 'shell'];
		const args = worker_args(batch);
		expect(args[0]).toBe('--worker');
		expect(args.slice(1)).toEqual(batch);
	});
});

describe('a throw in a worker', () => {
	it('while a world runs is the run’s finding, and the worker goes on', () => {
		const ended: string[] = [];
		die_of(
			new TypeError('boom'),
			() => true,
			(line) => ended.push(line)
		);
		expect(ended).toEqual([]);
	});

	it('with no world running ends the worker, named in one marked line, even while another module keeps a listener for uncaught throws', () => {
		const lasting = (): void => {};
		process.on('uncaughtException', lasting);
		process.on('unhandledRejection', lasting);
		try {
			const ended: string[] = [];
			die_of(
				new TypeError('boom'),
				() => false,
				(line) => ended.push(line)
			);
			expect(ended).toEqual(['[sim-worker-died] TypeError: boom']);
		} finally {
			process.off('uncaughtException', lasting);
			process.off('unhandledRejection', lasting);
		}
	});
});

describe('a batch', () => {
	it('fails for each finding of its pool: a worker that died between runs, and workers that died of memory past the limit', () => {
		const died = {
			seed: 8,
			oracle: 'idle_crash' as const,
			detail: 'its worker exited (1) between runs'
		};
		const verdict = batch_verdict(2, {
			died_between: [died],
			reruns: [1, 2, 3],
			idle_memory_deaths: [4]
		});
		expect(verdict.failed).toBe(4);
		expect(verdict.findings.map((f) => f.oracle)).toEqual(['idle_crash', 'heap']);
		expect(batch_verdict(0, { died_between: [], reruns: [1], idle_memory_deaths: [] })).toEqual({
			failed: 0,
			findings: []
		});
	});
});

/** A worker process as the pool sees it: what it was sent, whether it was killed. */
class FakeWorker extends EventEmitter {
	readonly stderr = new EventEmitter();
	readonly sent: Array<{ seed: number }> = [];
	killed = false;

	send(job: { seed: number }): boolean {
		this.sent.push(job);
		return true;
	}

	kill(): boolean {
		this.killed = true;
		return true;
	}

	/** Its run of the last seed sent comes back, its heap `used` of `limit`. */
	answer(used = 0, limit = 100): void {
		const seed = this.sent.at(-1)!.seed;
		this.emit('message', { result: { seed } as RunResult, heap: { used, limit } });
	}

	/** It dies, having said `said`: its process exits, then its pipes close. */
	die(code: number | null, signal: string | null, said = ''): void {
		if (said) this.stderr.emit('data', Buffer.from(said));
		this.emit('exit', code, signal);
		this.emit('close', code, signal);
	}
}

const OOM = 'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory';

function pool(size: number): { pool: Pool; made: FakeWorker[] } {
	const made: FakeWorker[] = [];
	const p = new Pool(size, () => {
		const w = new FakeWorker();
		made.push(w);
		return w;
	});
	return { pool: p, made };
}

const run = (p: Pool, seed: number) => p.run(seed, 1, Infinity);

describe('the pool', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('runs a seed again in a new worker, and counts it, when its worker ran out of heap after other runs', async () => {
		const { pool: p, made } = pool(1);
		const first = run(p, 1);
		made[0].answer();
		await first;
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const second = run(p, 2);
		made[0].die(null, 'SIGABRT', OOM);
		expect(made).toHaveLength(2);
		expect(made[1].sent.map((j) => j.seed)).toEqual([2]);
		made[1].answer();
		expect(await second).toEqual({ result: { seed: 2 }, worker: 2 });
		expect(p.reruns).toEqual([2]);
	});

	it('runs a seed again when its worker said it ran out of heap long before it ended, the line split across two chunks (macOS prints a native stack of many kilobytes after the line, past the stderr tail the pool keeps)', async () => {
		const { pool: p, made } = pool(1);
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const first = run(p, 1);
		made[0].answer();
		await first;
		const second = run(p, 2);
		const frames = Array.from(
			{ length: 200 },
			(_, i) => `${i}: 0x107a7aaa0 v8::internal::Factory::NewFillerObject [libnode.dylib]`
		).join('\n');
		made[0].stderr.emit('data', Buffer.from('FATAL ERROR: Reached he'));
		made[0].stderr.emit('data', Buffer.from('ap limit Allocation failed\n'));
		made[0].die(null, 'SIGABRT', frames);
		expect(made).toHaveLength(2);
		expect(p.reruns).toEqual([2]);
		made[1].answer();
		await second;
	});

	it('runs a seed again once only: out of heap in its fresh worker too, it is filed as running out of heap alone', async () => {
		const { pool: p, made } = pool(1);
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const first = run(p, 1);
		made[0].answer();
		await first;
		const second = run(p, 2);
		made[0].die(null, 'SIGABRT', OOM);
		made[1].die(null, 'SIGABRT', OOM);
		expect(made).toHaveLength(2);
		expect(p.reruns).toEqual([2]);
		const { result } = await second;
		expect(result.broken[0].detail.split('\n')[0]).toBe(
			'its worker ran out of heap running this seed alone; it last said:'
		);
	});

	it('reads all a worker said, and its last answer, before it hears the worker end (a process exits before its pipes close)', async () => {
		const { pool: p, made } = pool(1);
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const first = run(p, 1);
		made[0].emit('exit', 0, null);
		made[0].answer();
		made[0].emit('close', 0, null);
		expect(await first).toEqual({ result: { seed: 1 }, worker: 1 });
		const second = run(p, 2);
		made[1].answer();
		await second;
		const third = run(p, 3);
		made[1].emit('exit', null, 'SIGABRT');
		made[1].stderr.emit('data', Buffer.from(OOM));
		made[1].emit('close', null, 'SIGABRT');
		expect(p.reruns).toEqual([3]);
		made[2].answer();
		await third;
	});

	it('counts a worker that died of memory between runs toward the heap limit, never as a crash', async () => {
		const { pool: p, made } = pool(2);
		const one = [run(p, 1), run(p, 2)];
		made[0].answer();
		made[1].answer();
		await Promise.all(one);
		made[0].die(null, 'SIGKILL');
		made[1].die(null, 'SIGABRT', OOM);
		expect(p.died_between).toEqual([]);
		expect(p.idle_memory_deaths).toEqual([1, 2]);
	});

	it('gives its new worker the rerun, not a replay that waits for a busy one (else the rerun waits behind it, and with every worker idle and used, waits forever)', async () => {
		const { pool: p, made } = pool(2);
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const one = [run(p, 1), run(p, 2)];
		made[0].answer();
		made[1].answer();
		await Promise.all(one);
		const three = run(p, 3);
		const four = run(p, 4);
		made[1].answer();
		await four;
		const replay = p.run(4, 1, Infinity, 2);
		expect(made[1].sent.map((j) => j.seed)).toEqual([2, 4]);
		made[0].die(null, 'SIGABRT', OOM);
		expect(made).toHaveLength(3);
		expect(made[2].sent.map((j) => j.seed)).toEqual([3]);
		made[2].answer();
		expect((await three).worker).toBe(3);
		expect(made[2].sent.map((j) => j.seed)).toEqual([3, 4]);
		made[2].answer();
		expect((await replay).worker).toBe(3);
	}, 2000);

	it('retires a worker whose run hung, and hears its exit as expected', async () => {
		const { pool: p, made } = pool(1);
		const first = run(p, 1);
		made[0].emit('message', { hung: 'after tab 0: click link #1: the loop ran no task' });
		const { result } = await first;
		expect(result.broken[0].oracle).toBe('hung');
		expect(made[0].killed).toBe(true);
		made[0].die(3, null);
		expect(p.died_between).toEqual([]);
		const second = run(p, 2);
		expect(made[1].sent.map((j) => j.seed)).toEqual([2]);
		made[1].answer();
		await second;
	});

	it('files a run whose worker ended with the watchdog’s code before its hang report came as hung, never as a crash (#2263)', async () => {
		const { pool: p, made } = pool(1);
		const first = run(p, 1);
		made[0].die(3, null);
		const { result } = await first;
		expect(result.broken.map((b) => b.oracle)).toEqual(['hung']);
		expect(result.broken[0].detail).not.toContain('exited (3)');
		expect(p.died_between).toEqual([]);
	});

	it('files a worker that died running a seed as a worker’s death, which no seeded test can show (#2263)', async () => {
		const { pool: p, made } = pool(1);
		const first = run(p, 1);
		made[0].die(1, null, '[sim-worker-died] TypeError: boom');
		const { result } = await first;
		expect(result.broken.map((b) => b.oracle)).toEqual(['worker_death']);
	});

	it('takes no answer from a worker after its exit (its seed already went to a fresh worker)', async () => {
		const { pool: p, made } = pool(1);
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const first = run(p, 1);
		made[0].answer();
		await first;
		const second = run(p, 2);
		made[0].die(null, 'SIGKILL');
		expect(() => made[0].answer()).not.toThrow();
		made[1].answer();
		expect(await second).toEqual({ result: { seed: 2 }, worker: 2 });
	});

	it('gives a rerun a new worker even while a used one is idle', async () => {
		const { pool: p, made } = pool(2);
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const one = [run(p, 1), run(p, 2)];
		made[0].answer();
		made[1].answer();
		await Promise.all(one);
		const three = run(p, 3);
		const four = run(p, 4);
		made[0].answer();
		await three;
		expect(made[1].sent.at(-1)!.seed).toBe(4);
		made[1].die(null, 'SIGABRT', OOM);
		expect(made).toHaveLength(3);
		expect(made[2].sent.map((j) => j.seed)).toEqual([4]);
		expect(made[0].sent.map((j) => j.seed)).toEqual([1, 3]);
		made[2].answer();
		expect((await four).worker).toBe(3);
	});

	it('files the seed when a used worker dies of an error, and runs it nowhere else', async () => {
		const { pool: p, made } = pool(1);
		const first = run(p, 1);
		made[0].answer();
		await first;
		const second = run(p, 2);
		made[0].die(1, null, `${died_line(new TypeError('boom is not a function'))}\n`);
		const { result } = await second;
		expect(result.broken[0].detail.split('\n')[0]).toBe(
			'its worker threw TypeError: boom is not a function; it last said:'
		);
		expect(made).toHaveLength(1);
		expect(p.reruns).toEqual([]);
	});

	it('files a worker that dies between runs as a finding, with the seeds it ran, and gives the next seed a new worker', async () => {
		const { pool: p, made } = pool(1);
		const first = run(p, 1);
		made[0].answer();
		await first;
		const said = `${died_line(new TypeError('late timer'))}\n`;
		made[0].die(1, null, said);
		expect(p.died_between).toEqual([
			{
				seed: 1,
				oracle: 'idle_crash',
				detail: idle_death({ code: 1, signal: null, said, seeds: [1] })
			}
		]);
		const second = run(p, 2);
		expect(made[0].sent).toHaveLength(1);
		expect(made[1].sent.map((j) => j.seed)).toEqual([2]);
		made[1].answer();
		await second;
	});

	it('retires a worker whose heap is half full, and hears its exit as expected', async () => {
		const { pool: p, made } = pool(1);
		const said = vi.spyOn(console, 'error').mockImplementation(() => {});
		const first = run(p, 1);
		made[0].answer(60, 100);
		await first;
		expect(made[0].killed).toBe(true);
		expect(p.retired).toBe(1);
		made[0].die(null, 'SIGTERM');
		expect(said).not.toHaveBeenCalled();
		expect(p.died_between).toEqual([]);
		const second = run(p, 2);
		expect(made[1].sent.map((j) => j.seed)).toEqual([2]);
		made[1].answer();
		await second;
	});
});
