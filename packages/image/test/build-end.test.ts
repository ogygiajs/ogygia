// The build's end runs once per server leg, after the prerender and before the adapter: at the
// server leg's own end when Vite builds the legs (Kit 2), at this plugin's last `buildApp` when an
// app build hook builds them (Kit 3), and, late, as the server leg is written in a Kit 3 watch
// rebuild. One end runs at a time, and each belongs to the app build whose leg it ends.
import { expect, test } from 'vitest';
import { BuildEnd, type End } from '../src/vite/build-end.ts';

const SUPERSEDED = { code: 'image_build_superseded' };

function noted(ran: string[], name: string): End {
	return async (last) => {
		ran.push(last !== null ? `${name}, late` : name);
		return {};
	};
}

function held(ran: string[], name: string, named: Record<string, string> = {}) {
	const gate = Promise.withResolvers<void>();
	const end: End = async (last) => {
		ran.push(`${name}${last !== null ? ', late,' : ''} starts`);
		await gate.promise;
		ran.push(`${name} ends`);
		return named;
	};
	return { end, release: () => gate.resolve(), fail: (e: Error) => gate.reject(e) };
}

function naming(got: unknown[], named: Record<string, string>): End {
	return async (last) => {
		got.push(last);
		return { ...last, ...named };
	};
}

const failing: End = () => Promise.reject(new Error('a file was not made'));

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

async function leg(end: BuildEnd, run: End, watched: boolean): Promise<void> {
	await (await end.started(watched)).written(run);
}

function state(p: Promise<unknown>): Promise<unknown> {
	return Promise.race([
		p.then(
			() => 'done',
			(e: unknown) => e
		),
		tick().then(() => 'pending')
	]);
}

test('with no app build hook running (a single vite.build()), the server leg written is the end', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	await leg(end, noted(ran, 'end'), false);
	expect(ran).toEqual(['end']);
});

test('when Vite builds the legs after the app build hooks (Kit 2), the end runs as the server leg is written', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	await end.open();
	await end.close();
	await leg(end, noted(ran, 'end'), false);
	expect(ran).toEqual(['end']);
});

test('when Vite builds and watches the legs (Kit 2), every rebuild ends as its server leg is written, not late', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	await end.open();
	await end.close();
	await leg(end, noted(ran, 'build'), true);
	await leg(end, noted(ran, 'rebuild'), true);
	expect(ran).toEqual(['build', 'rebuild']);
});

test('a leg an app build hook starts and does not wait for ends as it is written, once the hooks are over', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	await end.open();
	const started = await end.started(false);
	await end.close();
	await started.written(noted(ran, 'end'));
	expect(ran).toEqual(['end']);
});

test("when an app build hook builds the legs (Kit 3), the end waits for this plugin's last buildApp", async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	await end.open();
	await leg(end, noted(ran, 'end'), false);
	ran.push('prerender');
	expect(ran).toEqual(['prerender']);
	await end.close();
	expect(ran).toEqual(['prerender', 'end']);
	await end.close();
	expect(ran).toEqual(['prerender', 'end']);
});

test('a server leg built twice in one app build (no watch) owes one end, the last one written', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	await end.open();
	await leg(end, noted(ran, 'first pass'), false);
	await leg(end, noted(ran, 'second pass'), false);
	expect(ran).toEqual([]);
	await end.close();
	expect(ran).toEqual(['second pass']);
});

test('a server leg built twice before it is written (no watch) is no rebuild: its end is owed', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	await end.open();
	await end.started(false);
	await leg(end, noted(ran, 'end'), false);
	expect(ran).toEqual([]);
	await end.close();
	expect(ran).toEqual(['end']);
});

test('a server leg built after the last buildApp (no watch) ends as it is written, not late', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	await end.open();
	await leg(end, noted(ran, 'build'), false);
	await end.close();
	await leg(end, noted(ran, 'built after'), false);
	expect(ran).toEqual(['build', 'built after']);
});

test("when an app build hook builds and watches the legs (Kit 3), a rebuild's end runs late, as its server leg is written", async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	await end.open();
	await leg(end, noted(ran, 'build'), true);
	ran.push('prerender');
	await end.close();
	await leg(end, noted(ran, 'rebuild'), true);
	await leg(end, noted(ran, 'next rebuild'), true);
	expect(ran).toEqual(['prerender', 'build', 'rebuild, late', 'next rebuild, late']);
});

test("a watch rebuild that starts while the first build's end runs (Kit 3) goes on after it, and ends late, never beside it", async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const first = held(ran, 'build');
	await end.open();
	await leg(end, first.end, true);
	const closed = end.close();
	const started = end.started(true);
	expect(await state(started)).toBe('pending');
	first.release();
	await closed;
	await (await started).written(noted(ran, 'rebuild'));
	expect(ran).toEqual(['build starts', 'build ends', 'rebuild, late']);
});

test("a watch rebuild that starts before this plugin's last buildApp (Kit 3) runs the owed end first, and the last buildApp runs no other", async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	await end.open();
	await leg(end, noted(ran, 'build'), true);
	const rebuild = await end.started(true);
	expect(ran).toEqual(['build']);
	await end.close();
	await rebuild.written(noted(ran, 'rebuild'));
	expect(ran).toEqual(['build', 'rebuild, late']);
});

test("this plugin's last buildApp waits for the owed end a watch rebuild runs, so the adapter comes after it", async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const first = held(ran, 'build');
	await end.open();
	await leg(end, first.end, true);
	const started = end.started(true);
	const closed = end.close();
	expect(await state(closed)).toBe('pending');
	first.release();
	await started;
	await closed;
	expect(ran).toEqual(['build starts', 'build ends']);
});

test('a watched server leg written twice (two outputs) before the last buildApp ends the first, then itself late', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	await end.open();
	const started = await end.started(true);
	await started.written(noted(ran, 'first output'));
	await started.written(noted(ran, 'second output'));
	expect(ran).toEqual(['first output', 'second output, late']);
});

test('a watch rebuild whose server leg is written while the last rebuild ends (Kit 3) ends after it, never beside it', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const last = held(ran, 'rebuild');
	await end.open();
	await leg(end, noted(ran, 'build'), true);
	await end.close();
	const rebuild = await end.started(true);
	const next = await end.started(true);
	const rebuilt = rebuild.written(last.end);
	const written = next.written(noted(ran, 'next rebuild'));
	expect(await state(written)).toBe('pending');
	expect(ran).toEqual(['build', 'rebuild, late, starts']);
	last.release();
	await rebuilt;
	await written;
	expect(ran).toEqual(['build', 'rebuild, late, starts', 'rebuild ends', 'next rebuild, late']);
});

test('a watch rebuild (Kit 3) gets what the last end named its files by, so its pages find the last build files', async () => {
	const end = new BuildEnd();
	const got: unknown[] = [];
	await end.open();
	await leg(end, naming(got, { url: 'bytes' }), true);
	await end.close();
	await leg(end, naming(got, { card: 'shown' }), true);
	await expect(leg(end, failing, true)).rejects.toThrow();
	await leg(end, naming(got, {}), true);
	expect(got).toEqual([null, { url: 'bytes' }, { url: 'bytes', card: 'shown' }]);
});

test('a watch rebuild that runs the owed end gets what it named its files by', async () => {
	const end = new BuildEnd();
	const got: unknown[] = [];
	await end.open();
	await leg(end, naming(got, { url: 'bytes' }), true);
	await leg(end, naming(got, {}), true);
	expect(got).toEqual([null, { url: 'bytes' }]);
});

test('a watch rebuild whose end failed (Kit 3) leaves the next rebuild to end, late', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	await end.open();
	await leg(end, noted(ran, 'build'), true);
	await end.close();
	await expect(leg(end, failing, true)).rejects.toThrow('a file was not made');
	await leg(end, noted(ran, 'next rebuild'), true);
	expect(ran).toEqual(['build', 'next rebuild, late']);
});

for (const watched of [false, true])
	test(`a failing end fails this plugin's last buildApp, ${watched ? 'watched' : 'not watched'}, so the build stops before the adapter`, async () => {
		const end = new BuildEnd();
		await end.open();
		await leg(end, failing, watched);
		await expect(end.close()).rejects.toThrow('a file was not made');
		await expect(end.close()).rejects.toThrow('a file was not made');
	});

test("a watched first end that failed leaves the next rebuild to end late with no names, and still fails this plugin's last buildApp", async () => {
	const end = new BuildEnd();
	const got: unknown[] = [];
	await end.open();
	await leg(end, failing, true);
	await expect(end.started(true)).rejects.toThrow('a file was not made');
	await leg(end, naming(got, { url: 'bytes' }), true);
	await leg(end, naming(got, {}), true);
	expect(got).toEqual([{}, { url: 'bytes' }]);
	await expect(end.close()).rejects.toThrow('a file was not made');
});

test('a watch rebuild after a first build that failed to compile ends late, with no names: no hook comes after its prerender', async () => {
	const end = new BuildEnd();
	const got: unknown[] = [];
	await end.open();
	await end.started(true);
	await leg(end, naming(got, {}), true);
	expect(got).toEqual([{}]);
});

test('a build that failed after its server leg was written leaves the next build on the same plugin to start fresh', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	await end.open();
	await leg(end, noted(ran, 'failed build'), false);
	await end.open();
	await leg(end, noted(ran, 'next build'), false);
	await end.close();
	expect(ran).toEqual(['next build']);
});

test('a build that failed before its server leg was written leaves the next build on the same plugin to start fresh', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	await end.open();
	await end.started(false);
	await end.open();
	await leg(end, noted(ran, 'next build'), false);
	await end.close();
	expect(ran).toEqual(['next build']);
});

test('a new app build after a watched one (Kit 3) starts fresh, not late', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	await end.open();
	await leg(end, noted(ran, 'watched build'), true);
	await end.close();
	await end.open();
	await leg(end, noted(ran, 'next build'), false);
	await end.close();
	expect(ran).toEqual(['watched build', 'next build']);
});

test("a new app build starts once an old build's running end is over, and the old end names nothing for it", async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const got: unknown[] = [];
	const old = held(ran, 'old', { url: 'old' });
	await end.open();
	await leg(end, old.end, true);
	const closed = end.close();
	await tick();
	const opened = end.open();
	expect(await state(opened)).toBe('pending');
	old.release();
	await closed;
	await opened;
	await leg(end, naming(got, { url: 'new' }), true);
	await end.close();
	await leg(end, naming(got, {}), true);
	expect(got).toEqual([null, { url: 'new' }]);
});

test("an old rebuild's running end that fails is over for a new app build, and fails only its own leg", async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const old = held(ran, 'old');
	await end.open();
	await leg(end, noted(ran, 'build'), true);
	await end.close();
	const rebuilt = leg(end, old.end, true);
	await tick();
	const opened = end.open();
	old.fail(new Error('a file was not made'));
	await expect(rebuilt).rejects.toThrow('a file was not made');
	await opened;
	await leg(end, noted(ran, 'next build'), false);
	await end.close();
	expect(ran).toEqual(['build', 'old, late, starts', 'next build']);
});

test('a rebuild that waits its turn when a new app build starts is refused with a code, at once, and its end never runs', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const running = held(ran, 'rebuild');
	await end.open();
	await leg(end, noted(ran, 'build'), true);
	await end.close();
	const first = await end.started(true);
	const second = await end.started(true);
	const rebuilt = first.written(running.end);
	const waiting = second.written(noted(ran, 'old rebuild'));
	const starting = end.started(true);
	await tick();
	const opened = end.open();
	void starting.catch(() => {});
	expect(await state(waiting)).toMatchObject(SUPERSEDED);
	expect(await state(starting)).toMatchObject(SUPERSEDED);
	running.release();
	await rebuilt;
	await opened;
	expect(ran).toEqual(['build', 'rebuild, late, starts', 'rebuild ends']);
});

for (const how of ['waiting', 'ended', 'outside'] as const)
	test(`a leg an old app build started (${how}), written after a new one starts, is refused with a code and changes nothing of it`, async () => {
		const end = new BuildEnd();
		const ran: string[] = [];
		await end.open();
		let old = await end.started(true);
		if (how !== 'waiting') {
			if (how === 'ended') await old.written(noted(ran, 'build'));
			await end.close();
			old = await end.started(true);
		}
		await end.open();
		await expect(old.written(noted(ran, 'old rebuild'))).rejects.toMatchObject(SUPERSEDED);
		await leg(end, noted(ran, 'next build'), true);
		await end.close();
		expect(ran).toEqual([...(how === 'ended' ? ['build'] : []), 'next build']);
	});

test('a rebuild granted its turn in the same step a new app build starts is refused: its end never runs', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	await end.open();
	await leg(end, noted(ran, 'build'), true);
	await end.close();
	const old = await end.started(true);
	const written = old.written(noted(ran, 'old rebuild'));
	const opened = end.open();
	await expect(written).rejects.toMatchObject(SUPERSEDED);
	await opened;
	expect(ran).toEqual(['build']);
});

test('an app build replaced before it started (two opens, an end running) is refused with a code, and the newer starts', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const old = held(ran, 'old');
	await end.open();
	await leg(end, old.end, false);
	const closed = end.close();
	await tick();
	const second = end.open();
	const third = end.open();
	expect(await state(second)).toMatchObject(SUPERSEDED);
	old.release();
	await closed;
	await third;
});

test('two ends with no app build hook (two vite.build()s on one plugin) run one at a time', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const first = held(ran, 'first');
	const one = leg(end, first.end, false);
	await tick();
	const two = leg(end, noted(ran, 'second'), false);
	expect(await state(two)).toBe('pending');
	first.release();
	await one;
	await two;
	expect(ran).toEqual(['first starts', 'first ends', 'second']);
});
