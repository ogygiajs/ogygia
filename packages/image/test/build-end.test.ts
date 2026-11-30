// The build's end runs once per server leg, after the prerender and before the adapter: at the
// server leg's own end when Vite builds the legs (Kit 2), at this plugin's last `buildApp` when an
// app build hook builds them (Kit 3), and, late, as the server leg is written in a Kit 3 watch
// rebuild. One end of an app build runs at a time, and each belongs to the app build whose leg it
// ends. (Failed builds, and builds after them: build-end-hooks.test.ts, on real pages.)
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { BuildEnd, type End, type ServerLeg } from '../src/vite/build-end.ts';

let said: string[] = [];

beforeEach(() => {
	said = [];
	vi.spyOn(console, 'warn').mockImplementation((m: unknown) => void said.push(String(m)));
});

afterEach(() => vi.restoreAllMocks());

function noted(ran: string[], name: string): End {
	return async (_, late) => void ran.push(late ? `${name}, late` : name);
}

function held(ran: string[], name: string) {
	const gate = Promise.withResolvers<void>();
	const end: End = async (_, late) => {
		ran.push(`${name}${late ? ', late,' : ''} starts`);
		await gate.promise;
		ran.push(`${name} ends`);
	};
	return { end, release: () => gate.resolve() };
}

function naming(got: unknown[], named: Record<string, string>): End {
	return async (names) => {
		got.push(Object.fromEntries(names));
		for (const [id, to] of Object.entries(named)) names.set(id, to);
	};
}

function failing(named: Record<string, string> = {}): End {
	return async (names) => {
		for (const [id, to] of Object.entries(named)) names.set(id, to);
		throw new Error('a file was not made');
	};
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

function leg_in(end: BuildEnd, watched: boolean): ServerLeg {
	const leg = end.leg(watched);
	if (!leg) throw new Error('the end is owned: there is no leg');
	return leg;
}

const written = (leg: ServerLeg, end: End, own = true): Promise<void> => leg.written(end, own);

async function built(leg: ServerLeg, end: End): Promise<void> {
	await leg.start();
	await written(leg, end);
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

/** An app build whose server leg is written, and the app build's own context. */
async function owing(end: BuildEnd, run: End, watched: boolean) {
	const app = {};
	end.open(app);
	const leg = leg_in(end, watched);
	await built(leg, run);
	return { app, leg };
}

/** An app build whose hooks are over before its legs are built (Kit 2). */
async function outside(end: BuildEnd): Promise<void> {
	const app = {};
	end.open(app);
	await end.close(app);
}

test('with no app build hook running (a single vite.build()), the server leg written is the end', async () => {
	const ran: string[] = [];
	await built(leg_in(new BuildEnd(), false), noted(ran, 'end'));
	expect(ran).toEqual(['end']);
});

test('when Vite builds the legs after the app build hooks (Kit 2), the end runs as the server leg is written', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	await outside(end);
	await built(leg_in(end, false), noted(ran, 'end'));
	expect(ran).toEqual(['end']);
});

test('when Vite builds and watches the legs (Kit 2), every rebuild ends as its server leg is written, not late', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	await outside(end);
	const leg = leg_in(end, true);
	expect(await leg.start()).toBe(false);
	await written(leg, noted(ran, 'build'));
	expect(await leg.start()).toBe(false);
	await written(leg, noted(ran, 'rebuild'));
	expect(ran).toEqual(['build', 'rebuild']);
});

test('a leg an app build hook starts and does not wait for ends as it is written, once the hooks are over', async () => {
	const end = new BuildEnd();
	const app = {};
	const ran: string[] = [];
	end.open(app);
	const leg = leg_in(end, false);
	await leg.start();
	await end.close(app);
	await written(leg, noted(ran, 'end'));
	expect(ran).toEqual(['end']);
});

test("when an app build hook builds the legs (Kit 3), the end waits for this plugin's last buildApp, and a second call of that runs no other", async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const { app } = await owing(end, noted(ran, 'end'), false);
	ran.push('prerender');
	await end.close(app);
	expect(ran).toEqual(['prerender', 'end']);
	await end.close(app);
	expect(ran).toEqual(['prerender', 'end']);
});

test('a server leg built twice in one app build (no watch) owes one end, the last one written, and neither is late', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const { app } = await owing(end, noted(ran, 'first pass'), false);
	const again = leg_in(end, false);
	expect(await again.start()).toBe(false);
	await written(again, noted(ran, 'second pass'));
	expect(ran).toEqual([]);
	await end.close(app);
	expect(ran).toEqual(['second pass']);
});

test('a server leg built after the last buildApp (no watch) ends as it is written, not late', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const { app } = await owing(end, noted(ran, 'build'), false);
	await end.close(app);
	await built(leg_in(end, false), noted(ran, 'built after'));
	expect(ran).toEqual(['build', 'built after']);
});

test('one server leg written twice (two outputs) before the last buildApp owes one end, the last one written, under watch too', async () => {
	for (const watched of [false, true]) {
		const end = new BuildEnd();
		const ran: string[] = [];
		const app = {};
		end.open(app);
		const leg = leg_in(end, watched);
		await leg.start();
		await written(leg, noted(ran, 'first output'));
		await written(leg, noted(ran, 'second output'));
		await end.close(app);
		expect(ran).toEqual(['second output']);
	}
});

test("under watch, the end of a server leg written to its environment's own output folder is owned: a bundle that started before and is written after, to another folder, takes nothing of it, before the last buildApp and after", async () => {
	for (const watched of [false, true]) {
		const end = new BuildEnd();
		const ran: string[] = [];
		const got: unknown[] = [];
		const app = {};
		end.open(app);
		const leg = leg_in(end, true);
		await leg.start();
		const nested = leg_in(end, watched);
		await nested.start();
		await written(leg, naming(got, { url: 'bytes' }));
		await written(nested, noted(ran, 'nested'), false);
		await end.close(app);
		await written(nested, noted(ran, 'nested'), false);
		await built(leg, naming(got, {}));
		expect(ran).toEqual([]);
		expect(got).toEqual([{}, { url: 'bytes' }]);
	}
});

test('under watch, a bundle that starts once the end is owned has no leg: as it is owed, as it runs, once it ran, and in a rebuild of a build that failed to compile', async () => {
	const end = new BuildEnd();
	const going = held([], 'build');
	const { app, leg } = await owing(end, going.end, true);
	for (const watched of [false, true]) expect(end.leg(watched)).toBe(null);
	const closed = end.close(app);
	await tick();
	expect(end.leg(false)).toBe(null);
	going.release();
	await closed;
	expect(end.leg(false)).toBe(null);
	await leg.start();
	expect(end.leg(false)).toBe(null);
	end.open({});
	const failed = leg_in(end, true);
	await failed.start();
	await failed.start();
	expect(end.leg(false)).toBe(null);
});

test("under watch, the server leg's end takes the place of the one a bundle written before it owes, watched or not", async () => {
	for (const watched of [false, true]) {
		const end = new BuildEnd();
		const ran: string[] = [];
		const app = {};
		end.open(app);
		const leg = leg_in(end, true);
		await leg.start();
		const nested = leg_in(end, watched);
		await nested.start();
		await written(nested, noted(ran, 'nested'), false);
		await written(leg, noted(ran, 'end'));
		await end.close(app);
		expect(ran).toEqual(['end']);
	}
});

test('a watched server leg that writes to a folder of its own ends all the same, and its rebuilds late, after a build that failed to compile too', async () => {
	for (const fails of [false, true]) {
		const end = new BuildEnd();
		const ran: string[] = [];
		const app = {};
		end.open(app);
		const leg = leg_in(end, true);
		await leg.start();
		if (!fails) await written(leg, noted(ran, 'end'), false);
		if (!fails) await end.close(app);
		await leg.start();
		await written(leg, noted(ran, 'rebuild'), false);
		expect(ran).toEqual(fails ? ['rebuild, late'] : ['end', 'rebuild, late']);
	}
});

test('a leg that is not watched and starts again (a second output) is no rebuild', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const { app, leg } = await owing(end, noted(ran, 'first output'), false);
	expect(await leg.start()).toBe(false);
	await written(leg, noted(ran, 'second output'));
	await end.close(app);
	expect(ran).toEqual(['second output']);
});

test("when an app build hook builds and watches the legs (Kit 3), a rebuild's end runs late, as its server leg is written", async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const { app, leg } = await owing(end, noted(ran, 'build'), true);
	await end.close(app);
	for (const name of ['rebuild', 'next rebuild']) {
		expect(await leg.start()).toBe(true);
		await written(leg, noted(ran, name));
	}
	expect(ran).toEqual(['build', 'rebuild, late', 'next rebuild, late']);
});

test("a watch rebuild that starts while the first build's end runs (Kit 3) goes on after it, and ends late, never beside it", async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const first = held(ran, 'build');
	const { app, leg } = await owing(end, first.end, true);
	const closed = end.close(app);
	const started = leg.start();
	expect(await state(started)).toBe('pending');
	first.release();
	await closed;
	expect(await started).toBe(true);
	await written(leg, noted(ran, 'rebuild'));
	expect(ran).toEqual(['build starts', 'build ends', 'rebuild, late']);
});

test("this plugin's last buildApp waits for the owed end a watch rebuild runs, so the adapter comes after it, and runs no other", async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const first = held(ran, 'build');
	const { app, leg } = await owing(end, first.end, true);
	const started = leg.start();
	const closed = end.close(app);
	expect(await state(closed)).toBe('pending');
	first.release();
	expect(await started).toBe(true);
	await closed;
	expect(ran).toEqual(['build starts', 'build ends']);
});

test('a watch rebuild that starts while the last one ends (Kit 3) goes on after it, never beside it', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const last = held(ran, 'rebuild');
	const { app, leg } = await owing(end, noted(ran, 'build'), true);
	await end.close(app);
	await leg.start();
	const rebuilt = written(leg, last.end);
	const started = leg.start();
	expect(await state(started)).toBe('pending');
	last.release();
	await rebuilt;
	expect(await started).toBe(true);
	await written(leg, noted(ran, 'next rebuild'));
	expect(ran).toEqual(['build', 'rebuild, late, starts', 'rebuild ends', 'next rebuild, late']);
});

test('a watch rebuild (Kit 3) gets every name an end gave a file, a failed one too, so its pages find the files', async () => {
	const end = new BuildEnd();
	const got: unknown[] = [];
	const { app, leg } = await owing(end, failing({ made: 'bytes' }), true);
	await expect(end.close(app)).rejects.toThrow('a file was not made');
	await built(leg, naming(got, { card: 'shown' }));
	await leg.start();
	await expect(written(leg, failing({ other: 'bytes' }))).rejects.toThrow('a file was not made');
	await built(leg, naming(got, {}));
	expect(got).toEqual([{ made: 'bytes' }, { made: 'bytes', card: 'shown', other: 'bytes' }]);
});

test('an end that is not late starts with no names of an earlier one', async () => {
	const end = new BuildEnd();
	const got: unknown[] = [];
	const leg = leg_in(end, true);
	await built(leg, naming(got, { url: 'bytes' }));
	await built(leg, naming(got, {}));
	expect(got).toEqual([{}, {}]);
});

for (const watched of [false, true])
	test(`a failing end fails this plugin's last buildApp, ${watched ? 'watched' : 'not watched'}, each time it is called, so the build stops before the adapter`, async () => {
		const end = new BuildEnd();
		const { app } = await owing(end, failing(), watched);
		await expect(end.close(app)).rejects.toThrow('a file was not made');
		await expect(end.close(app)).rejects.toThrow('a file was not made');
		expect(said).toEqual([]);
	});

test("an owed end that fails before a watch rebuild says so with a code, stops no rebuild, and still fails this plugin's last buildApp, before and after that rebuild", async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const { app, leg } = await owing(end, failing(), true);
	expect(await leg.start()).toBe(true);
	expect(said).toHaveLength(1);
	expect(said[0]).toMatch(/a file was not made[\s\S]*\/e\/image_owed_end/);
	await expect(end.close(app)).rejects.toThrow('a file was not made');
	await written(leg, noted(ran, 'rebuild'));
	await expect(end.close(app)).rejects.toThrow('a file was not made');
	await built(leg, noted(ran, 'next rebuild'));
	expect(said).toHaveLength(1);
	expect(ran).toEqual(['rebuild, late', 'next rebuild, late']);
});

test('a watch rebuild after a first build that failed to compile ends late: no hook comes after its prerender', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const app = {};
	end.open(app);
	const leg = leg_in(end, true);
	expect(await leg.start()).toBe(false);
	expect(await leg.start()).toBe(true);
	await end.close(app);
	await written(leg, noted(ran, 'rebuild'));
	expect(await leg.start()).toBe(true);
	await written(leg, noted(ran, 'next rebuild'));
	expect(ran).toEqual(['rebuild, late', 'next rebuild, late']);
});

test('a new app build after a watched one (Kit 3) starts fresh, not late', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const { app } = await owing(end, noted(ran, 'watched build'), true);
	await end.close(app);
	const next = await owing(end, noted(ran, 'next build'), false);
	await end.close(next.app);
	expect(ran).toEqual(['watched build', 'next build']);
});

test('only a build after one that stopped short of its end is told so', async () => {
	const end = new BuildEnd();
	expect(end.open({})).toBe(false);
	expect(end.open({})).toBe(true);
	await outside(end);
	expect(end.open({})).toBe(false);
	const ending = held([], 'end');
	const { app } = await owing(end, ending.end, false);
	expect(end.open({})).toBe(true);
	const again = await owing(end, ending.end, false);
	const closed = end.close(again.app);
	await tick();
	expect(end.open({})).toBe(true);
	ending.release();
	await closed;
	await end.close(app);
	const failed = await owing(end, failing(), false);
	await expect(end.close(failed.app)).rejects.toThrow('a file was not made');
	expect(end.open({})).toBe(false);
});

test("an app build's last hook runs its own end, never a newer one's", async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const first = await owing(end, noted(ran, 'first'), false);
	const next = await owing(end, noted(ran, 'next'), false);
	await end.close(first.app);
	expect(ran).toEqual(['first']);
	await end.close(next.app);
	expect(ran).toEqual(['first', 'next']);
});

test('a last hook called with a context no first hook had ends the app build that started last; with none started, it ends nothing', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	await end.close({});
	await owing(end, noted(ran, 'end'), false);
	await end.close({});
	await end.close({});
	expect(ran).toEqual(['end']);
});

test('an end of one leg waits for the one that runs in another of its app build, never beside it', async () => {
	const ran: string[] = [];
	const end = new BuildEnd();
	const first = held(ran, 'first');
	const leg = leg_in(end, false);
	await leg.start();
	const going = written(leg, first.end);
	const other = leg_in(end, false);
	await other.start();
	const second = written(other, noted(ran, 'second'));
	expect(await state(second)).toBe('pending');
	first.release();
	await going;
	await second;
	expect(ran).toEqual(['first starts', 'first ends', 'second']);
});

test('when Vite builds and watches the legs (Kit 2), a rebuild after one whose end failed ends as its server leg is written, not late', async () => {
	const ran: string[] = [];
	const leg = leg_in(new BuildEnd(), true);
	await leg.start();
	await expect(written(leg, failing())).rejects.toThrow('a file was not made');
	for (const name of ['failed', 'rebuild']) {
		expect(await leg.start()).toBe(false);
		const done = written(leg, name === 'failed' ? failing() : noted(ran, name));
		if (name === 'failed') await expect(done).rejects.toThrow('a file was not made');
		else await done;
	}
	expect(ran).toEqual(['rebuild']);
});

test('two ends with no app build hook (two vite.build()s on one plugin, one after the other) each run', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	await built(leg_in(end, false), noted(ran, 'first'));
	await built(leg_in(end, true), noted(ran, 'second'));
	await built(leg_in(end, false), noted(ran, 'third'));
	expect(ran).toEqual(['first', 'second', 'third']);
});
