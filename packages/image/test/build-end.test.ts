// The build's end runs once per server leg, after the prerender and before the adapter: at the
// server leg's own end when Vite builds the legs (Kit 2), at this plugin's last `buildApp` when an
// app build hook builds them (Kit 3), and, late, as the server leg is written in a Kit 3 watch
// rebuild. One end runs at a time, and each belongs to the app build whose leg it ends. (Failed
// builds, and builds that would overlap: build-end-hooks.test.ts, on real pages.)
import { afterEach, expect, test, vi } from 'vitest';
import { BuildEnd, type End, type ServerLeg } from '../src/vite/build-end.ts';

const RUNNING = { code: 'image_build_running' };
const ENDED = { code: 'image_build_ended' };

afterEach(() => vi.restoreAllMocks());

function noted(ran: string[], name: string): End {
	return {
		make: async (_, late) => void ran.push(late ? `${name}, late` : name),
		check: () => void ran.push(`${name} checked`)
	};
}

function held(ran: string[], name: string) {
	const gate = Promise.withResolvers<void>();
	const end: End = {
		make: async (_, late) => {
			ran.push(`${name}${late ? ', late,' : ''} starts`);
			await gate.promise;
			ran.push(`${name} ends`);
		},
		check: () => {}
	};
	return { end, release: () => gate.resolve() };
}

function naming(got: unknown[], named: Record<string, string>): End {
	return {
		make: async (names) => {
			got.push(Object.fromEntries(names));
			for (const [id, to] of Object.entries(named)) names.set(id, to);
		},
		check: () => {}
	};
}

function failing(named: Record<string, string> = {}): End {
	return {
		make: async (names) => {
			for (const [id, to] of Object.entries(named)) names.set(id, to);
			throw new Error('a file was not made');
		},
		check: () => {}
	};
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

async function built(leg: ServerLeg, run: End): Promise<void> {
	await leg.start();
	await leg.written(run);
	leg.closed();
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
	const leg = end.leg(watched);
	await built(leg, run);
	return { app, leg };
}

test('with no app build hook running (a single vite.build()), the server leg written is the end', async () => {
	const ran: string[] = [];
	await built(new BuildEnd().leg(false), noted(ran, 'end'));
	expect(ran).toEqual(['end']);
});

test('when Vite builds the legs after the app build hooks (Kit 2), the end runs as the server leg is written', async () => {
	const end = new BuildEnd();
	const app = {};
	const ran: string[] = [];
	end.open(app);
	await end.close(app);
	end.over(app);
	await built(end.leg(false), noted(ran, 'end'));
	expect(ran).toEqual(['end']);
});

test('when Vite builds and watches the legs (Kit 2), every rebuild ends as its server leg is written, not late', async () => {
	const end = new BuildEnd();
	const app = {};
	const ran: string[] = [];
	end.open(app);
	await end.close(app);
	const leg = end.leg(true);
	expect(await leg.start()).toBe(false);
	await leg.written(noted(ran, 'build'));
	expect(await leg.start()).toBe(false);
	await leg.written(noted(ran, 'rebuild'));
	expect(ran).toEqual(['build', 'rebuild']);
});

test('a leg an app build hook starts and does not wait for ends as it is written, once the hooks are over', async () => {
	const end = new BuildEnd();
	const app = {};
	const ran: string[] = [];
	end.open(app);
	const leg = end.leg(false);
	await leg.start();
	await end.close(app);
	await leg.written(noted(ran, 'end'));
	expect(ran).toEqual(['end']);
});

test("when an app build hook builds the legs (Kit 3), the end waits for this plugin's last buildApp, and a second call of that only checks", async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const { app } = await owing(end, noted(ran, 'end'), false);
	ran.push('prerender');
	await end.close(app);
	expect(ran).toEqual(['prerender', 'end']);
	await end.close(app);
	expect(ran).toEqual(['prerender', 'end', 'end checked']);
});

test('a server leg built twice in one app build (no watch) owes one end, the last one written, and neither is late', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const { app } = await owing(end, noted(ran, 'first pass'), false);
	const again = end.leg(false);
	expect(await again.start()).toBe(false);
	await again.written(noted(ran, 'second pass'));
	expect(ran).toEqual([]);
	await end.close(app);
	expect(ran).toEqual(['second pass']);
});

test('a server leg built after the last buildApp (no watch) ends as it is written, not late', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const { app } = await owing(end, noted(ran, 'build'), false);
	await end.close(app);
	await built(end.leg(false), noted(ran, 'built after'));
	expect(ran).toEqual(['build', 'built after']);
});

test('one server leg written twice (two outputs) before the last buildApp owes one end, the last one written, under watch too', async () => {
	for (const watched of [false, true]) {
		const end = new BuildEnd();
		const ran: string[] = [];
		const app = {};
		end.open(app);
		const leg = end.leg(watched);
		await leg.start();
		await leg.written(noted(ran, 'first output'));
		await leg.written(noted(ran, 'second output'));
		await end.close(app);
		expect(ran).toEqual(['second output']);
	}
});

test("when an app build hook builds and watches the legs (Kit 3), a rebuild's end runs late, as its server leg is written", async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const { app, leg } = await owing(end, noted(ran, 'build'), true);
	await end.close(app);
	for (const name of ['rebuild', 'next rebuild']) {
		expect(await leg.start()).toBe(true);
		await leg.written(noted(ran, name));
		leg.closed();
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
	await leg.written(noted(ran, 'rebuild'));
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

test("the last buildApp checks the pages when a watch rebuild ran the owed end, with the rebuild's own check once that one is written", async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const { app, leg } = await owing(end, noted(ran, 'build'), true);
	await leg.start();
	await end.close(app);
	await leg.written(noted(ran, 'rebuild'));
	await end.close(app);
	expect(ran).toEqual(['build', 'build checked', 'rebuild, late', 'rebuild checked']);
});

test('a page the check finds marked fails the last buildApp', async () => {
	const end = new BuildEnd();
	const check = (): never => {
		throw new Error('a mark is left');
	};
	const { app, leg } = await owing(end, { make: async () => {}, check }, true);
	await leg.start();
	await expect(end.close(app)).rejects.toThrow('a mark is left');
});

test('a watch rebuild written while the last one ends (Kit 3) ends after it, never beside it', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const last = held(ran, 'rebuild');
	const { app, leg } = await owing(end, noted(ran, 'build'), true);
	await end.close(app);
	await leg.start();
	const rebuilt = leg.written(last.end);
	const written = leg.written(noted(ran, 'next rebuild'));
	expect(await state(written)).toBe('pending');
	last.release();
	await rebuilt;
	await written;
	expect(ran).toEqual(['build', 'rebuild, late, starts', 'rebuild ends', 'next rebuild, late']);
});

test('a watch rebuild (Kit 3) gets every name an end gave a file, a failed one too, so its pages find the files', async () => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	const end = new BuildEnd();
	const got: unknown[] = [];
	const { app, leg } = await owing(end, failing({ made: 'bytes' }), true);
	await expect(end.close(app)).rejects.toThrow('a file was not made');
	await built(leg, naming(got, { card: 'shown' }));
	await leg.start();
	await expect(leg.written(failing({ other: 'bytes' }))).rejects.toThrow('a file was not made');
	await built(leg, naming(got, {}));
	expect(got).toEqual([{ made: 'bytes' }, { made: 'bytes', card: 'shown', other: 'bytes' }]);
});

test('an end that is not late starts with no names of an earlier one', async () => {
	const end = new BuildEnd();
	const got: unknown[] = [];
	const leg = end.leg(true);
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
	});

test("an owed end that fails before a watch rebuild says so, stops no rebuild, and still fails this plugin's last buildApp, before and after that rebuild", async () => {
	const said = vi.spyOn(console, 'error').mockImplementation(() => {});
	const end = new BuildEnd();
	const ran: string[] = [];
	const { app, leg } = await owing(end, failing(), true);
	expect(await leg.start()).toBe(true);
	expect(said.mock.calls).toEqual([['a file was not made']]);
	await expect(end.close(app)).rejects.toThrow('a file was not made');
	await leg.written(noted(ran, 'rebuild'));
	await expect(end.close(app)).rejects.toThrow('a file was not made');
	await built(leg, noted(ran, 'next rebuild'));
	expect(said.mock.calls).toHaveLength(1);
	expect(ran).toEqual(['rebuild, late', 'next rebuild, late']);
});

test('a watch rebuild after a first build that failed to compile ends late: no hook comes after its prerender', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const app = {};
	end.open(app);
	const leg = end.leg(true);
	expect(await leg.start()).toBe(false);
	expect(await leg.start()).toBe(true);
	await end.close(app);
	await leg.written(noted(ran, 'rebuild'));
	expect(ran).toEqual(['rebuild, late']);
});

test('a rebuild after a first build that failed to compile may still adapt, so no other app build starts', async () => {
	const end = new BuildEnd();
	end.open({});
	const leg = end.leg(true);
	await leg.start();
	await built(leg, noted([], 'rebuild'));
	expect(() => end.open({})).toThrow(expect.objectContaining(RUNNING));
});

test('two writes of one leg that ends as it is written run one at a time', async () => {
	const ran: string[] = [];
	const first = held(ran, 'first');
	const leg = new BuildEnd().leg(false);
	await leg.start();
	const one = leg.written(first.end);
	const two = leg.written(noted(ran, 'second'));
	expect(await state(two)).toBe('pending');
	first.release();
	await one;
	await two;
	expect(ran).toEqual(['first starts', 'first ends', 'second']);
});

test('a build that prerenders as its leg is written (Kit 2) and one that rebuilds late never have a leg open at once, whichever is first', async () => {
	const end = new BuildEnd();
	const late = await owing(end, noted([], 'build'), true);
	await end.close(late.app);
	end.over(late.app);
	const app = {};
	end.open(app);
	await end.close(app);
	end.over(app);
	const marking = end.leg(true);
	await built(marking, noted([], 'build'));
	await late.leg.start();
	await expect(marking.start()).rejects.toMatchObject(RUNNING);
	late.leg.closed();
	await marking.start();
	await expect(late.leg.start()).rejects.toMatchObject(RUNNING);
	marking.closed();
	expect(await late.leg.start()).toBe(true);
});

test('a new app build after a watched one (Kit 3) starts fresh, not late', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	const { app } = await owing(end, noted(ran, 'watched build'), true);
	await end.close(app);
	end.over(app);
	const next = await owing(end, noted(ran, 'next build'), false);
	await end.close(next.app);
	expect(ran).toEqual(['watched build', 'next build']);
});

test('only a build that replaces one whose hooks stopped short is told so', async () => {
	const end = new BuildEnd();
	const apps = [{}, {}, {}, {}];
	expect(end.open(apps[0]!)).toBe(false);
	await end.close(apps[0]!);
	end.over(apps[0]!);
	expect(end.open(apps[1]!)).toBe(false);
	expect(end.open(apps[2]!)).toBe(true);
	await built(end.leg(false), failing());
	await expect(end.close(apps[2]!)).rejects.toThrow('a file was not made');
	expect(end.open(apps[3]!)).toBe(true);
});

test('a hook of another app build is refused, with no app build hook running too', async () => {
	const end = new BuildEnd();
	await expect(end.close({})).rejects.toMatchObject(ENDED);
	expect(() => end.over({})).toThrow(expect.objectContaining(ENDED));
	end.open({});
	await expect(end.close({})).rejects.toMatchObject(ENDED);
	expect(() => end.over({})).toThrow(expect.objectContaining(ENDED));
});

test('a leg written that never started is refused, and one refused at its start too', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	await expect(end.leg(false).written(noted(ran, 'end'))).rejects.toMatchObject(ENDED);
	const open = end.leg(false);
	await open.start();
	const refused = end.leg(false);
	await expect(refused.start()).rejects.toMatchObject(RUNNING);
	await expect(refused.written(noted(ran, 'end'))).rejects.toMatchObject(ENDED);
	expect(ran).toEqual([]);
});

test('a leg that closes before it started, and twice, changes nothing', async () => {
	const end = new BuildEnd();
	const leg = end.leg(false);
	leg.closed();
	await leg.start();
	leg.closed();
	leg.closed();
	await leg.start();
	await expect(end.leg(false).start()).rejects.toMatchObject(RUNNING);
});

test("another environment's bundle holds up the next app build until it closes, each its own", async () => {
	const end = new BuildEnd();
	end.open({});
	const [client, edge] = [end.bundle(), end.bundle()];
	client.start();
	edge.start();
	client.closed();
	expect(() => end.open({})).toThrow(expect.objectContaining(RUNNING));
	edge.closed();
	expect(end.open({})).toBe(true);
});

test('the process listens for workers once, however many app builds run, and only while one does', async () => {
	vi.resetModules();
	const { BuildEnd: Own } = (await import('../src/vite/build-end.ts')) as {
		BuildEnd: typeof BuildEnd;
	};
	const listeners = process.listenerCount('worker');
	for (let round = 0; round < 2; round++) {
		const running = [];
		for (let i = 0; i < 12; i++) {
			const end = new Own();
			end.open({});
			running.push({ end, ...(await owing(end, noted([], 'end'), false)) });
			expect(process.listenerCount('worker')).toBe(listeners + 1);
		}
		for (const { end, app } of running) {
			expect(process.listenerCount('worker')).toBe(listeners + 1);
			await end.close(app);
			end.over(app);
		}
		expect(process.listenerCount('worker')).toBe(listeners);
	}
});

test('two ends with no app build hook (two vite.build()s on one plugin, one after the other) each run', async () => {
	const end = new BuildEnd();
	const ran: string[] = [];
	await built(end.leg(false), noted(ran, 'first'));
	await built(end.leg(true), noted(ran, 'second'));
	await built(end.leg(false), noted(ran, 'third'));
	expect(ran).toEqual(['first', 'second', 'third']);
});
