import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRun, lifeOf, scope, stage, STALE, trace, type Staging } from '../src/index.ts';
import { held as heldBy } from '../src/scope.ts';
import { runDefinition } from '../src/testing.ts';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

afterEach(() => {
	vi.restoreAllMocks();
});

/** A live value and the changes a stage makes to it, in order. */
function live() {
	const log: string[] = [];
	return { log, value: 'old' };
}

describe('build and commit', () => {
	it('builds off to the side, then switches in at once', async () => {
		const owner = scope();
		const page = live();
		const next = stage(owner, {
			build: async () => {
				await wait(10);
				return 'new';
			},
			commit: (built) => {
				page.value = built;
			}
		});
		expect(next.commit()).toBe(false); // (not built yet)
		expect(page.value).toBe('old');
		expect(await next.ready).toBe('new');
		expect(page.value).toBe('old');
		expect(next.commit()).toBe(true);
		expect(page.value).toBe('new');
		expect(next.commit()).toBe(false); // once
	});

	it('a commit after the owner closed is refused, and the build is given back', async () => {
		const owner = scope();
		const page = live();
		const next = stage(owner, {
			build: ({ discard }) => {
				page.log.push('preloaded');
				discard(() => page.log.push('dropped'));
				return 'new';
			},
			commit: (built) => {
				page.value = built;
			}
		});
		await next.ready;
		owner.close();
		expect(next.commit()).toBe(false);
		expect(page.value).toBe('old');
		expect(page.log).toEqual(['preloaded', 'dropped']);
	});

	it('a committed stage gives nothing back when its owner closes', async () => {
		const owner = scope();
		const page = live();
		const next = stage(owner, {
			build: ({ discard }) => {
				discard(() => page.log.push('dropped'));
				return 'new';
			},
			commit: (built) => {
				page.value = built;
			}
		});
		await next.ready;
		expect(next.commit()).toBe(true);
		owner.close();
		expect(page.value).toBe('new');
		expect(page.log).toEqual([]);
	});
});

describe('an owner that closes first', () => {
	it('ready is STALE at once, and what the build made so far is given back', async () => {
		const owner = scope();
		const page = live();
		let release!: () => void;
		const next = stage(owner, {
			build: async ({ discard }) => {
				page.log.push('a');
				discard(() => page.log.push('drop a'));
				await new Promise<void>((r) => (release = r));
				page.log.push('b');
				discard(() => page.log.push('drop b'));
				return 'new';
			},
			commit: (built) => {
				page.value = built;
			}
		});
		await wait(0);
		owner.close();
		expect(await next.ready).toBe(STALE);
		expect(page.log).toEqual(['a', 'drop a']);
		// the build lands late: what it makes then is given back at once
		release();
		await wait(0);
		expect(page.log).toEqual(['a', 'drop a', 'b', 'drop b']);
		expect(next.commit()).toBe(false);
		expect(page.value).toBe('old');
	});

	it('the build’s signal aborts when the owner closes', async () => {
		const owner = scope();
		let signal!: AbortSignal;
		const next = stage(owner, {
			build: (s) => {
				signal = s.signal;
				return new Promise<string>(() => {});
			},
			commit: () => {}
		});
		expect(signal.aborted).toBe(false);
		owner.close();
		expect(signal.aborted).toBe(true);
		expect(await next.ready).toBe(STALE);
	});

	it('an owner already closed never builds', async () => {
		const owner = scope();
		owner.close();
		const build = vi.fn(() => 'new');
		const next = stage(owner, { build, commit: () => {} });
		expect(await next.ready).toBe(STALE);
		expect(build).not.toHaveBeenCalled();
		expect(next.commit()).toBe(false);
	});
});

describe('failures', () => {
	it('a commit that throws puts back what it changed, gives back the build, and throws', async () => {
		const owner = scope();
		const page = live();
		const next = stage(owner, {
			build: ({ discard }) => {
				discard(() => page.log.push('dropped'));
				return 'new';
			},
			commit: (built, undo) => {
				const was = page.value;
				page.value = built;
				undo(() => {
					page.value = was;
					page.log.push('undone');
				});
				throw new Error('half way');
			}
		});
		await next.ready;
		expect(() => next.commit()).toThrow('half way');
		expect(page.value).toBe('old');
		expect(page.log).toEqual(['undone', 'dropped']);
		expect(next.commit()).toBe(false);
	});

	it('a build that throws gives back what it made, and ready rejects', async () => {
		const owner = scope();
		const page = live();
		const next = stage(owner, {
			build: async ({ discard }) => {
				discard(() => page.log.push('dropped'));
				await wait(0);
				throw new Error('no page');
			},
			commit: () => {}
		});
		await expect(next.ready).rejects.toThrow('no page');
		expect(page.log).toEqual(['dropped']);
		expect(next.commit()).toBe(false);
	});

	it('a build that gives STALE while the owner is open gives back what it made, and the stage ends (#2844)', async () => {
		const owner = scope();
		const page = live();
		let late: Staging['signal'] | undefined;
		const next = stage(owner, {
			build: async ({ discard, signal }) => {
				late = signal;
				discard(() => page.log.push('first'));
				discard(() => page.log.push('second'));
				await wait(0);
				return STALE;
			},
			commit: () => {}
		});
		expect(await next.ready).toBe(STALE);
		expect(page.log).toEqual(['second', 'first']);
		expect(late?.aborted).toBe(true);
		expect(next.commit()).toBe(false);
		expect(heldBy(lifeOf(owner))).toBe(0);
		owner.close();
		expect(page.log).toEqual(['second', 'first']);
	});

	it('a step that throws is said once, and the others still run', async () => {
		const said = vi.spyOn(console, 'error').mockImplementation(() => {});
		const owner = scope();
		const page = live();
		const next = stage(owner, {
			name: 'navigation',
			build: ({ discard }) => {
				discard(() => page.log.push('first'));
				discard(() => {
					throw new Error('stuck');
				});
				return 'new';
			},
			commit: () => {}
		});
		await next.ready;
		expect(() => owner.close()).not.toThrow();
		expect(page.log).toEqual(['first']);
		expect(said).toHaveBeenCalledTimes(1);
		expect(String(said.mock.calls[0][0])).toContain('machine_stage_step_failed');
		expect(String(said.mock.calls[0][0])).toContain('navigation');
	});

	it('refuses a build or commit that is not a function', () => {
		expect(() => stage(scope(), { build: 1 as never, commit: () => {} })).toThrow(
			/machine_bad_option/
		);
		expect(() => stage(scope(), { build: () => 1, commit: null as never })).toThrow(
			/machine_bad_option/
		);
	});
});

describe('a commit in progress', () => {
	it('a commit that closes its owner keeps what it committed (#343)', async () => {
		// a navigation: the stage belongs to the visit, and switching the page in moves the machine
		// on, which closes that visit
		const nav = createRun(
			runDefinition<{ loading: {}; shown: {} }>()({
				name: 'nav',
				initial: 'loading',
				steps: { loading: ['shown'], shown: [] }
			})
		);
		const page = live();
		const next = stage(nav.visit(), {
			build: ({ discard }) => {
				page.log.push('sheet in');
				discard(() => page.log.push('sheet out'));
				return 'new';
			},
			commit: (built) => {
				page.value = built;
				nav.$go('shown');
			}
		});
		await next.ready;
		expect(next.commit()).toBe(true);
		expect(nav.now.kind).toBe('shown');
		expect(page.value).toBe('new');
		expect(page.log).toEqual(['sheet in']);
	});

	it('a commit that closes its owner and then throws still puts everything back', async () => {
		const owner = scope();
		const page = live();
		const next = stage(owner, {
			build: ({ discard }) => {
				discard(() => page.log.push('discard'));
				return 'new';
			},
			commit: (built, undo) => {
				page.value = built;
				undo(() => (page.value = 'old'));
				owner.close();
				throw new Error('half way');
			}
		});
		await next.ready;
		expect(() => next.commit()).toThrow('half way');
		expect(page.value).toBe('old');
		expect(page.log).toEqual(['discard']);
	});
});

describe('after the commit', () => {
	it('a discard step given after the commit is dropped, not run (#344)', async () => {
		const owner = scope();
		const page = live();
		let staging!: Staging;
		const next = stage(owner, {
			build: (s) => ((staging = s), 'new'),
			commit: (built) => {
				page.value = built;
			}
		});
		await next.ready;
		expect(next.commit()).toBe(true);
		const late = vi.fn(() => (page.value = 'old'));
		staging.discard(late);
		owner.close();
		expect(late).not.toHaveBeenCalled();
		expect(page.value).toBe('new');
	});

	it('a discard step given after a discard runs at once', async () => {
		const owner = scope();
		let staging!: Staging;
		const next = stage(owner, {
			build: (s) => ((staging = s), 'new'),
			commit: () => {}
		});
		await next.ready;
		owner.close();
		const late = vi.fn();
		staging.discard(late);
		expect(late).toHaveBeenCalledOnce();
	});

	it('a stage that committed or was discarded leaves nothing on its owner (#345)', async () => {
		const owner = scope();
		for (let i = 0; i < 50; i++) {
			const next = stage(owner, { build: () => i, commit: () => {} });
			await next.ready;
			next.commit();
		}
		for (let i = 0; i < 50; i++) {
			const failed = stage(owner, {
				build: () => {
					throw new Error('no');
				},
				commit: () => {}
			});
			await failed.ready.catch(() => {});
		}
		expect(heldBy(lifeOf(owner))).toBe(0);
		owner.close();
	});

	it('discard and undo steps run newest first', async () => {
		const owner = scope();
		const page = live();
		const left = stage(owner, {
			build: ({ discard }) => {
				discard(() => page.log.push('discard 1'));
				discard(() => page.log.push('discard 2'));
				return 'new';
			},
			commit: (_built, undo) => {
				undo(() => page.log.push('undo 1'));
				undo(() => page.log.push('undo 2'));
				throw new Error('half way');
			}
		});
		await left.ready;
		expect(() => left.commit()).toThrow('half way');
		expect(page.log).toEqual(['undo 2', 'undo 1', 'discard 2', 'discard 1']);
	});

	it('an ended stage keeps none of its discard steps, not even one given late', async () => {
		const steps = (s: unknown) => (s as { _steps: unknown[] })._steps.length;
		let staging!: Staging;
		const committed = stage(scope(), {
			build: (s) => ((staging = s), s.discard(() => {}), 'new'),
			commit: () => {}
		});
		await committed.ready;
		expect(committed.commit()).toBe(true);
		staging.discard(() => {});
		expect(steps(committed)).toBe(0);

		const owner = scope();
		const discarded = stage(owner, {
			build: (s) => (s.discard(() => {}), 'new'),
			commit: () => {}
		});
		await discarded.ready;
		owner.close();
		expect(steps(discarded)).toBe(0);
	});

	it('a commit ends the stage in committed', async () => {
		const moves = trace({ only: (name) => name === 'stage' });
		const next = stage(scope(), { build: () => 'new', commit: () => {} });
		await next.ready;
		next.commit();
		moves.stop();
		expect(moves.lines().at(-1)).toMatch(/committing -> committed/);
	});
});
