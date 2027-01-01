// The always-on runner (src/ci.ts): a batch that did not run is never counted, a found branch never
// needs a forced push, and no error it reports carries the token.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dedent } from '../../../packages/core/src/contract/dedent.ts';
import {
	batch_result,
	FoundBranches,
	filing_error_line,
	free_branch,
	issue_body,
	issue_for,
	quality_line,
	seeded_test,
	redact,
	seen,
	signature,
	unreached_in_every,
	waiting_runs
} from '../src/ci.ts';
import { hung_head } from '../src/cli.ts';
import { died_line, idle_death, memory_finding } from '../src/watchdog.ts';
import { describe as describe_action, type Action } from '../src/workload.ts';

const OUT = JSON.stringify({ findings: [], steps_per_second: 10, replay_leaks: [] });

describe('a batch', () => {
	it('that found nothing or something is read', () => {
		expect(batch_result(0, null, () => OUT)).toEqual({ ran: JSON.parse(OUT) });
		expect(batch_result(1, null, () => OUT)).toEqual({ ran: JSON.parse(OUT) });
	});

	it('that found something is read, its count of failed seeds no failure of the batch (run 43426260639: `failed: 5` read as a batch that did not run, and nothing was filed)', () => {
		const found = JSON.stringify({
			failed: 5,
			findings: [{ seed: 17, oracle: 'ssr-hydrate', detail: 'x' }],
			steps_per_second: 10,
			replay_leaks: [123]
		});
		expect(batch_result(1, null, () => found)).toEqual({ ran: JSON.parse(found) });
	});

	it('that crashed, hung or had no build fails, whatever file is there', () => {
		for (const status of [2, 3, 134])
			expect(batch_result(status, null, () => OUT)).toEqual({
				failed: `the simulator ended with exit code ${status}`
			});
		expect(batch_result(null, 'SIGKILL', () => OUT)).toEqual({
			failed: 'the simulator ended with SIGKILL'
		});
	});

	it('that wrote no results fails', () => {
		expect(batch_result(0, null, () => null)).toEqual({ failed: 'the simulator wrote no results' });
	});
});

describe('a found branch', () => {
	const git = (cwd: string, ...a: string[]) =>
		execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], {
			cwd,
			stdio: 'pipe'
		})
			.toString()
			.trim();

	it('is the default branch at the push plus its test only, even when the default branch moved on during the run (run 43495274517: a branch from the simulated commit carried the default branch’s later workflow changes, and GitHub refused all five pushes)', () => {
		const dir = mkdtempSync(join(tmpdir(), 'dst-ci-'));
		try {
			const remote = `file://${join(dir, 'remote.git')}`;
			git(dir, 'init', '-q', '--bare', '-b', 'main', 'remote.git');
			git(dir, 'clone', '-q', remote, 'run');
			const run = join(dir, 'run');
			writeFileSync(join(run, 'a.txt'), 'a');
			git(run, 'add', 'a.txt');
			git(run, 'commit', '-q', '-m', 'simulated');
			git(run, 'push', '-q', 'origin', 'HEAD:main');
			const simulated = git(run, 'rev-parse', 'HEAD');
			git(dir, 'clone', '-q', remote, 'later');
			const later = join(dir, 'later');
			mkdirSync(join(later, '.github', 'workflows'), { recursive: true });
			writeFileSync(join(later, '.github', 'workflows', 'dst.yml'), 'on: push');
			git(later, 'add', '.');
			git(later, 'commit', '-q', '-m', 'a workflow changes on main');
			git(later, 'push', '-q', 'origin', 'HEAD:main');
			const tip = git(later, 'rev-parse', 'HEAD');

			const found = new FoundBranches(remote, run, undefined);
			const file = 'internal/sim/test/found/abc.test.ts';
			expect(found.push('abc', file, 'test source', 'test(sim): found abc')).toBe('sim/found-abc');
			expect(found.push('abc', file, 'test source', 'test(sim): found abc')).toBe(
				'sim/found-abc-2'
			);

			const bare = join(dir, 'remote.git');
			expect(git(bare, 'rev-parse', 'sim/found-abc^')).toBe(tip);
			expect(git(bare, 'diff', '--name-only', 'main', 'sim/found-abc')).toBe(file);
			expect(git(bare, 'show', `sim/found-abc:${file}`)).toBe('test source');
			expect(git(run, 'rev-parse', 'HEAD')).toBe(simulated);
			expect(git(run, 'status', '--porcelain')).toBe('');
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it('that could not be pushed is an error annotation naming the finding and the refusal', () => {
		const why = dedent`
			git push failed: Command failed: git push -q https://github.com/o/r.git x:refs/heads/x
			To https://github.com/o/r.git
			 ! [remote rejected] x -> x (refusing to allow a GitHub App to create or update workflow \`.github/workflows/dst.yml\` without \`workflows\` permission)
			error: failed to push some refs
		`;
		expect(filing_error_line('abc', why)).toBe(
			'::error title=DST could not file abc::! [remote rejected] x -> x (refusing to allow a GitHub App to create or update workflow `.github/workflows/dst.yml` without `workflows` permission)'
		);
		expect(filing_error_line('abc', 'gh failed: 100% broken')).toBe(
			'::error title=DST could not file abc::gh failed: 100%25 broken'
		);
	});

	it('is new even when its signature was filed before', () => {
		expect(free_branch('abc', new Set())).toBe('sim/found-abc');
		expect(free_branch('abc', new Set(['sim/found-abc']))).toBe('sim/found-abc-2');
		expect(free_branch('abc', new Set(['sim/found-abc', 'sim/found-abc-2']))).toBe(
			'sim/found-abc-3'
		);
	});
});

describe('a filed finding', () => {
	it('of workers rerun in fresh ones is an issue with no seeded test (a property of the batch: no one seed’s test could ever go red), its count and seeds in the body', () => {
		const heap = memory_finding([11, 12, 13], [14])!;
		const f = { ...heap, steps: 40, faults: [], actions: [], trace_tail: [] };
		expect(seeded_test(f)).toBe(false);
		const body = issue_body(f, 'abc', [f], null);
		expect(body).toContain('workers ran out of memory 4 times in one batch');
		expect(body).toContain('seeds rerun: 11, 12, 13');
		expect(body).toContain('died between runs: 14');
		expect(body).not.toContain('Failing test');
		expect(body).not.toContain('Replay:');
		expect(body).toContain('dst-signature: abc');
	});

	it('of a worker that died between runs is an issue with no seeded test (no one seed was running: its test could never go red)', () => {
		expect(seeded_test({ oracle: 'idle_crash' })).toBe(false);
	});

	it('of a worker that died running a seed is an issue with no seeded test (the seed run alone in a test kills no worker: its test could never go red, #2263)', () => {
		const f = {
			seed: 7,
			steps: 40,
			oracle: 'worker_death',
			detail: 'its worker exited (1); it last said:\n[sim-worker-died] TypeError: boom',
			faults: [],
			actions: [],
			trace_tail: []
		};
		expect(seeded_test(f)).toBe(false);
		const body = issue_body(f, 'abc', [f], null);
		expect(body).toContain('seed 7');
		expect(body).not.toContain('Failing test');
		expect(body).not.toContain('A finding of the whole batch');
	});

	it('of one seed carries its seeded test and its replay', () => {
		const f = {
			seed: 7,
			steps: 40,
			oracle: 'uncaught',
			detail: 'TypeError: x',
			faults: [],
			actions: ['tab 0: click link #1'],
			trace_tail: []
		};
		expect(seeded_test(f)).toBe(true);
		const body = issue_body(f, 'abc', [f], 'sim/found-abc');
		expect(body).toContain(
			'Failing test: `internal/sim/test/found/abc.test.ts` on branch `sim/found-abc`.'
		);
		expect(body).toContain('Replay: `pnpm -C internal/sim sim --seed 7 --steps 40`');
	});
});

describe("a finding's signature", () => {
	it('of a dead worker is how it died, not what it last said (a server log line that changed from run to run made each death its own issue: #2196, #2197, #2198, #2242, #2245, #2248 were all #2195)', () => {
		const died = (said: string) => ({
			oracle: 'crash',
			detail: `its worker ran out of heap running this seed alone; it last said:\n${said}`
		});
		const base = signature(
			died(dedent`
				[ogygia] https://ogygiajs.dev/e/secret_missing
				[404] GET /static
			`)
		);
		expect(
			signature(
				died(dedent`
					[500] GET /error-kit/boom
					Error: upstream exploded
				`)
			)
		).toBe(base);
		expect(signature(died(''))).toBe(base);
		expect(
			signature({
				oracle: 'crash',
				detail: 'its worker exited (7); it last said:\nbye'
			})
		).not.toBe(base);
	});

	it('of a dead worker is the line it wrote as it died: two unrelated crashes are two issues, one crash seen twice is one, whatever the server logged and handled', () => {
		const threw = (logged: string, error: Error) =>
			signature({
				oracle: 'crash',
				detail: idle_death({
					code: 1,
					signal: null,
					said: `${logged}\n${died_line(error)}\n`,
					seeds: [1, 2]
				})
			});
		const one = threw(
			'[404] GET /static',
			new Error("ENOENT: no such file, open '/opt/app/.svelte-kit/sim/11-2-v1-server-0/x.js'")
		);
		const again = threw(
			'[500] GET /error-kit/boom\nError: upstream exploded',
			new Error("ENOENT: no such file, open '/opt/app/.svelte-kit/sim/98-7-v1-server-1/x.js'")
		);
		const other = threw('[404] GET /static', new RangeError('Maximum call stack size exceeded'));
		expect(again).toBe(one);
		expect(other).not.toBe(one);
		const killed = (logged: string) =>
			signature({
				oracle: 'crash',
				detail: idle_death({ code: null, signal: 'SIGKILL', said: logged, seeds: [7] })
			});
		expect(killed('[500] GET /error-kit/boom\nError: upstream exploded')).toBe(
			killed('[404] GET /static')
		);
	});

	it('of a dead worker keeps its exit code or signal: exits 1, 3 and 7 are three issues, and one exit seen with other seeds and logs is one', () => {
		const exited = (code: number | null, signal: string | null, said: string, seeds: number[]) =>
			signature({ oracle: 'idle_crash', detail: idle_death({ code, signal, said, seeds }) });
		const one = exited(1, null, '[404] GET /static', [1, 2]);
		expect(exited(1, null, '[500] GET /error-kit/boom 42', [90, 91, 92])).toBe(one);
		expect(exited(3, null, '[404] GET /static', [1, 2])).not.toBe(one);
		expect(exited(7, null, '[404] GET /static', [1, 2])).not.toBe(one);
		expect(exited(3, null, '', [5])).not.toBe(exited(7, null, '', [5]));
		expect(exited(null, 'SIGKILL', '', [5])).not.toBe(exited(null, 'SIGTERM', '', [5]));
	});

	it('of workers that ran out of memory is one, whatever the counts and seeds', () => {
		const a = memory_finding([1, 2, 3, 4], []);
		const b = memory_finding([900, 901, 902, 903, 904], [905, 906]);
		expect(a).not.toBeNull();
		expect(signature(b!)).toBe(signature(a!));
	});

	// (a mutant is a rebuilt app: every file name and position in a stack moves, and each mutant's
	// baseline failure read as a new finding, a kill: gen 192, seed 11's five)
	it('is the same for an uncaught error whose stack points into another build', () => {
		const at = (file: string, line: number, column: number) => ({
			oracle: 'uncaught',
			detail: `after tab 0: click link #3: TypeError: c.navigate is not a function
    at Object.navigate (https://app.test/_app/immutable/${file}:${line}:${column})
    at https://app.test/_app/immutable/${file}:${line}:${column + 40}`
		});
		const base = signature(at('og-runtime-9038e5f3.BbtuYXh-.js', 6, 52784));
		expect(signature(at('og-runtime-9038e5f3.B4tu7Xh-.js', 6, 52784))).toBe(base);
		expect(signature(at('og-runtime-1a2b3c4d.CC3_pZej.js', 7, 1203))).toBe(base);
		// (what the error says, and where in the code, still tell findings apart)
		expect(
			signature({ ...at('og-runtime-9038e5f3.BbtuYXh-.js', 6, 52784), oracle: 'page-errors' })
		).not.toBe(base);
		expect(
			signature({
				oracle: 'uncaught',
				detail: at('og-runtime-9038e5f3.BbtuYXh-.js', 6, 52784).detail.replace(
					'Object.navigate',
					'Object.goto'
				)
			})
		).not.toBe(base);
	});
});

/** A page's two documents compared, as the oracles that compare them say it: the page, the line, and
 *  the differing line of each document (one may have none). */
const compared = (url: string, line: number, minus?: string, plus?: string): string =>
	[
		url,
		`at line ${line}:`,
		'            "Clock island:"',
		...(minus ? [minus] : []),
		'          <div class="island" data-counter="">',
		'  ---',
		'            "Clock island:"',
		...(plus ? [plus] : []),
		'          <div class="island" data-counter="">'
	].join('\n');
const FRESH =
	'-       <ogygia-region data-og-fp="93111da9a0372d84" entry="/_app/ogygia/og-region.b806dc28e3bc.js" margin="0px" src="/_app/immutable/og-region.b806dc28e3bc.XFApmc9q.js" wake="visible">';
const WOKEN =
	'+       <ogygia-region data-hydrated="" data-og-fp="93111da9a0372d84" entry="/_app/ogygia/og-region.b806dc28e3bc.js" margin="0px" src="/_app/immutable/og-region.b806dc28e3bc.XFApmc9q.js" wake="visible">';

/** Findings the scheduled runs filed over five days (2026-11-12 to 16), by the cause a person
 *  found when they read them: each group is one cause, filed as one issue per member. */
const TRIAGED: Record<string, ReadonlyArray<{ issue: number; oracle: string; detail: string }>> = {
	'the simulator settled before a host file read (#2010)': [
		{
			issue: 1918,
			oracle: 'page-errors',
			detail:
				'after tab 0: go to /mixed, press button #301 300 ms in: navigation: The operation was aborted.\n'
		},
		{
			issue: 1986,
			oracle: 'page-errors',
			detail: 'after tab 0: go to /mixed: navigation: The operation was aborted.\n'
		},
		{
			issue: 1987,
			oracle: 'page-errors',
			detail: 'after new tab at /mixed, behind: navigation: The operation was aborted.\n'
		},
		{
			issue: 1988,
			oracle: 'page-errors',
			detail: 'after tab 0: reload: navigation: The operation was aborted.\n'
		},
		{
			issue: 1989,
			oracle: 'page-errors',
			detail: 'after tab 0: back: navigation: The operation was aborted.\n'
		},
		{
			issue: 2001,
			oracle: 'page-errors',
			detail: 'after tab 0: forward: navigation: The operation was aborted.\n'
		}
	],
	'a declarative shadow root hydrated as a mismatch (#1929)': [
		[1980, 'after new tab at /dsd: https://app.test/dsd'],
		[1981, 'after tab 0: go to /dsd/b: https://app.test/dsd/b'],
		[1982, 'after tab 1: go to /dsd/b, press button #900 150 ms in: https://app.test/dsd/b'],
		[1983, 'after tab 1: go to /dsd: https://app.test/dsd'],
		[1984, 'after new tab at /dsd/b, behind: https://app.test/dsd/b']
	].map(([issue, head]) => ({
		issue: issue as number,
		oracle: 'ssr-hydrate',
		detail: dedent`
			${head}: warn: https://svelte.dev/e/hydration_mismatch
			warn: https://svelte.dev/e/hydration_mismatch
			warn: [ogygia] https://ogygiajs.dev/e/hydration_discarded?entry=%2F_app%2Fogygia%2Fog-region.554c6dadc6fa.js&strict=https%3A%2F%2Fsvelte.dev%2Fe%2Fhydration_failed
		`
	})),
	'a press stored before wake replayed after the router went back (#2007)': [
		{
			issue: 2000,
			oracle: 'page-errors',
			detail:
				'after tab 0: click link #468: unhandled: Error: No cached query found. This should be impossible. Please file a bug report.\n'
		},
		{
			issue: 2007,
			oracle: 'page-errors',
			detail:
				'after tab 0: back: unhandled: Error: No cached query found. This should be impossible. Please file a bug report.\n'
		}
	],
	'the simulator read a document happy-dom had not written yet (#2011)': [
		{
			issue: 1993,
			oracle: 'page-errors',
			detail: dedent`
				after tab 0: go to /router-depth/a/b/c: error: Failed to perform request to "https://app.test/router-depth/a/b/_app/immutable/chunks/D2GdFKTq.js". Status 404 .
				error: Failed to perform request to "https://app.test/router-depth/a/b/_app/immutable/chunks/DJZGB_Vt.js". Status 404 .
				error: Failed to perform request to "https://app.test/router-depth/a/b/_app/immutable/chunks/CRzLMJPS.js". Status 404 .
			`
		}
	],
	'a region resolved its code one folder too deep after back (#1995)': [
		{
			issue: 1995,
			oracle: 'page-errors',
			detail: dedent`
				after tab 1: back: error: Failed to perform request to "https://app.test/lab/deep/_app/immutable/chunks/C5Ra7F4u.js". Status 404 .
				error: Failed to perform request to "https://app.test/lab/deep/_app/immutable/chunks/90rmbuJx.js". Status 404 .
				error: Failed to perform request to "https://app.test/lab/deep/_app/immutable/chunks/XKyaHtl9.js". Status 404 .
			`
		}
	],
	'a page Kit remounts by design, not on the list yet (#1868)': [
		{
			issue: 1916,
			oracle: 'ssr-hydrate',
			detail:
				'after new tab at /lake-twins-kit: https://app.test/lake-twins-kit: warn: https://svelte.dev/e/hydration_mismatch'
		},
		{
			issue: 1920,
			oracle: 'ssr-hydrate',
			detail:
				'after tab 0: an outage 5 ms in, for 5000 ms: https://app.test/lake-twins-kit: warn: https://svelte.dev/e/hydration_mismatch'
		}
	],
	'a loaded runner, slow and not stuck, judged hung by real time (#1867)': [
		{
			issue: 1917,
			oracle: 'hung',
			detail: dedent`
				${hung_head(270754014, 12576, 1574, [...Array.from({ length: 16 }, () => ''), '12560 # action 17: tab 0: click link #557'])}
				queued tasks (6), first 20:
				  12639 net request 282 GET /_app/immutable/chunks/BKh1d1BY.js
			`
		},
		{
			issue: 1919,
			oracle: 'hung',
			detail: dedent`
				${hung_head(270754026, 2000, 561, ['', '', '2000 # action 3: tab 0: go to /context/lake'])}
				queued tasks (3), first 20:
				  61301 server timeout
			`
		}
	],
	'#1990': [
		{
			issue: 1990,
			oracle: 'mpa-equivalence',
			detail: compared('https://app.test/mixed', 2, '- <html>', '+ <html lang="en">')
		}
	],
	'#1992': [
		{
			issue: 1992,
			oracle: 'waste',
			detail:
				'https://app.test/static: said: warn: [ogygia] https://ogygiajs.dev/e/region_answer_denied?endpoint=%2F__ogygia__%3Fid%3Def6cf1a12aa0%26r%3D2141d477c436%26props%3DW3sic2FsdXRhdGlvbiI6MX0sIldlbGNvbWUiXQ%26exp%3D2049840000%26v%3D3%26s\n'
		}
	],
	'#1994': [
		{
			issue: 1994,
			oracle: 'mpa-equivalence',
			detail: compared(
				'https://app.test/soft-race',
				47,
				'-         <span data-guard-cancelled="1" hidden="">',
				'+         <span data-guard-cancelled="0" hidden="">'
			)
		}
	],
	'#1996': [
		{
			issue: 1996,
			oracle: 'paint-gate',
			detail:
				'after tab 0: back: at rest: https://app.test/server: the island load gate opened before DOMContentLoaded\n'
		}
	],
	'#2002': [
		{
			issue: 2002,
			oracle: 'stuck',
			detail:
				'at rest: https://app.test/nest-matrix/kit: at rest, still wake#3 waking, wake#4 waking\n'
		}
	],
	'#2003': [
		{
			issue: 2003,
			oracle: 'mpa-equivalence',
			detail: compared('https://app.test/about', 47, FRESH, WOKEN)
		}
	],
	'#2005': [
		{
			issue: 2005,
			oracle: 'outage-recovery',
			detail: compared(
				'https://app.test/ctx-setcontext-kit/plain',
				13,
				undefined,
				'+       <div aria-atomic="true" aria-live="assertive" id="svelte-announcer" style="position: absolute; left: 0; top: 0; clip: rect(0 0 0 0); clip-path: inset(50%); overflow: hidden; white-space: nowrap; width: 1px; height: 1px">'
			)
		}
	],
	'#2006': [
		{
			issue: 2006,
			oracle: 'outage-recovery',
			detail: compared(
				'https://app.test/head-budget-kit/b',
				9,
				'-     <style data-ogygia-region-css="/_app/immutable/assets/og-region.S87W4s8l.css">',
				'+     <link crossorigin="" href="/_app/immutable/assets/og-region.S87W4s8l.css" rel="stylesheet">'
			)
		}
	]
};

describe("a finding's cause", () => {
	it('is one signature for every finding a person traced to one cause, and a different one for each other cause (27 issues filed over five days for 15 causes)', () => {
		const by_cause = Object.entries(TRIAGED).map(([cause, list]) => ({
			cause,
			sigs: [...new Set(list.map((f) => signature(f)))]
		}));
		for (const { cause, sigs } of by_cause) expect(sigs, cause).toHaveLength(1);
		const owners = new Map<string, string>();
		for (const { cause, sigs } of by_cause) {
			expect(owners.get(sigs[0]), `${cause} shares its signature`).toBeUndefined();
			owners.set(sigs[0], cause);
		}
	});

	it('is the same whatever action showed it, for every kind of action the workload draws', () => {
		const actions: Record<Action['kind'], Action> = {
			click: { kind: 'click', tab: 0, nth: 3 },
			press: { kind: 'press', tab: 1, nth: 30 },
			goto: { kind: 'goto', tab: 0, path: '/a/b' },
			back: { kind: 'back', tab: 0 },
			forward: { kind: 'forward', tab: 0 },
			reload: { kind: 'reload', tab: 2 },
			open: { kind: 'open', path: '/a' },
			background: { kind: 'background', path: '/a' },
			offline: { kind: 'offline', tab: 0 },
			online: { kind: 'online', tab: 0 },
			wait: { kind: 'wait', ms: 500 },
			deploy: { kind: 'deploy' },
			away: { kind: 'away', tab: 0, nth: 2, ms: 20_000 },
			hurry: { kind: 'hurry', tab: 0, nth: 2, next: 5, after: 30 },
			hover: { kind: 'hover', tab: 0, nth: 4 },
			eager: { kind: 'eager', tab: 0, path: '/a', nth: 1, after: 150 },
			twice: { kind: 'twice', tab: 0, nth: 1, after: 40 },
			crowd: { kind: 'crowd', path: '/a', n: 4, spread: 200 },
			outage: { kind: 'outage', tab: 0, during: 'click', nth: 2, after: 30, lasts: 400 }
		};
		const bare = signature({ oracle: 'page-errors', detail: 'error: boom' });
		for (const a of Object.values(actions)) {
			const what = describe_action(a);
			expect(signature({ oracle: 'page-errors', detail: `after ${what}: error: boom` }), what).toBe(
				bare
			);
			expect(
				signature({ oracle: 'page-errors', detail: `after ${what}: at rest: error: boom` }),
				what
			).toBe(bare);
		}
	});
});

describe('two documents of a page compared', () => {
	const at = (url: string, minus = FRESH, plus = WOKEN) => ({
		oracle: 'mpa-equivalence',
		detail: compared(url, 47, minus, plus)
	});
	const rebuilt = (line: string) =>
		line.replaceAll('b806dc28e3bc.XFApmc9q', '1a2b3c4d5e6f.Cq9_x-1z');

	it('are one cause for the same difference on two paths under one page, whatever the build (#2003)', () => {
		const base = signature(at('https://app.test/about'));
		expect(signature(at('https://app.test/about/b'))).toBe(base);
		expect(signature(at('https://app.test/about', rebuilt(FRESH), rebuilt(WOKEN)))).toBe(base);
	});

	it('are two causes for two differences on sibling scenario pages under one segment', () => {
		expect(signature(at('https://app.test/remote-seed-gate/held'))).not.toBe(
			signature(
				at(
					'https://app.test/remote-seed-gate/kit',
					'-         <span data-guard-cancelled="1" hidden="">',
					'+         <span data-guard-cancelled="0" hidden="">'
				)
			)
		);
	});
});

describe('an open issue', () => {
	const detail = 'after tab 0: back: unhandled: Error: No cached query found.';
	const sig = signature({ oracle: 'page-errors', detail });
	const filed = (body: string, comments: string[] = []) => ({
		number: 7,
		title: 'dst: page-errors (e4d33210c9)',
		body,
		comments: comments.map((c) => ({ body: c, createdAt: '2026-11-16T00:00:00Z' }))
	});

	it('is found by the signature its body or a comment names', () => {
		expect(issue_for([filed(`a finding, dst-signature: ${sig}`)], sig)?.number).toBe(7);
		expect(issue_for([filed('a person wrote this', [`dst-signature: ${sig}`])], sig)?.number).toBe(
			7
		);
		expect(issue_for([filed('a person wrote this')], sig)).toBeUndefined();
	});

	it('filed under an older signature is found by the finding its body quotes (#2000 and #2007 were open together)', () => {
		const old = filed(dedent`
			The scheduled simulator run found something new. Oracle: \`page-errors\`.

			\`\`\`
			after tab 0: click link #468: unhandled: Error: No cached query found.
			\`\`\`

			dst-signature: a242f1d70e
		`);
		expect(issue_for([old], sig)?.number).toBe(7);
		expect(
			issue_for([{ ...old, title: 'dst: uncaught (a242f1d70e)' }], sig),
			'another oracle'
		).toBeUndefined();
	});
});

describe('where a cause was seen', () => {
	it('lists each seed with the action and page that showed it, the rest counted', () => {
		const list = Array.from({ length: 23 }, (_, i) => ({
			seed: 100 + i,
			detail: dedent`
				after tab 0: go to /dsd/${i}: https://app.test/dsd/${i}: warn: x
				more
			`
		}));
		const said = seen(list);
		expect(said.split('\n')[0]).toBe(
			'- seed 100: after tab 0: go to /dsd/0: https://app.test/dsd/0'
		);
		expect(said.split('\n')).toHaveLength(21);
		expect(said.split('\n')[20]).toBe('- and 3 more seeds');
		expect(seen([{ seed: 5, detail: compared('https://app.test/about', 47, FRESH, WOKEN) }])).toBe(
			'- seed 5: https://app.test/about'
		);
	});
});

describe('an error', () => {
	it('never carries a secret', () => {
		const said = redact('push https://x-access-token:s3cr3t@github.com failed (czNjcjN0)', [
			's3cr3t',
			'czNjcjN0',
			undefined
		]);
		expect(said).toBe('push https://x-access-token:***@github.com failed (***)');
	});
});

describe('recovery steps no batch reached', () => {
	it('are the ones every batch missed (a step one batch reached is reached)', () => {
		expect(
			unreached_in_every([
				['hole: offline -> idle', 'hole: retrying -> fetching'],
				['hole: retrying -> fetching', 'wake: offline -> cold']
			])
		).toEqual(['hole: retrying -> fetching']);
		expect(unreached_in_every([])).toEqual([]);
	});
});

describe('the quality line', () => {
	it('says the steps accounted for and the latest mutation run, with its date and how far it got', () => {
		expect(
			quality_line(
				{ accounted: 220, total: 228 },
				{ killed: 3, judged: 4, total: 10, rate: 75, at: '2026-11-12T03:50:00.000Z' }
			)
		).toBe(
			'steps accounted: 220/228 (96.5%); mutation kill rate: 75% (3/4 judged of 10, 2026-11-12)'
		);
		expect(quality_line(null, null)).toBe(
			'steps accounted: no sweep this run; mutation kill rate: no finished run yet'
		);
	});
});

describe('the good-neighbour count', () => {
	it('counts only queued runs from the last hours: runs stuck in the queue for days are no CI waiting (#1578)', () => {
		const now = Date.parse('2026-11-13T12:00:00Z');
		const runs = [
			{ created_at: '2026-11-13T11:50:00Z' },
			{ created_at: '2026-11-13T09:30:00Z' },
			{ created_at: '2026-11-13T06:00:00Z' },
			...Array.from({ length: 195 }, () => ({ created_at: '2026-11-11T08:00:00Z' }))
		];
		expect(waiting_runs(runs, now)).toBe(2);
		expect(waiting_runs([], now)).toBe(0);
	});
});
