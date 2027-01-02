import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dedent } from '../../packages/core/src/contract/dedent.ts';
import {
	browser_packages,
	cheap_plan,
	check_args,
	formal_rig_job,
	e2e_packages,
	E2E_SLICES,
	slice_takes,
	check_hash_parts,
	check_root_inputs,
	to_run,
	turbo_inputs,
	turbo_scope
} from './ci-plan-inputs.ts';

test('every package with a browser project runs in the browser jobs, a new one included', () => {
	const root = mkdtempSync(join(tmpdir(), 'browser-packages-'));
	const pkg = (dir: string, vitest?: string) => {
		mkdirSync(join(root, 'packages', dir), { recursive: true });
		if (vitest) writeFileSync(join(root, 'packages', dir, 'vitest.config.ts'), vitest);
	};
	pkg('core', 'const browsers = await browser_runs();');
	pkg('rewrite', 'const browsers = await browser_runs();');
	pkg('cli', "test: { environment: 'node' }");
	pkg('ogygia');
	assert.deepEqual(browser_packages(root), ['core', 'rewrite']);
	assert.ok(browser_packages().includes('rewrite'));
});

const INPUTS = turbo_inputs();

const TREE = [
	'100644 blob aaa\t.oxlintrc.json',
	'100644 blob abb\t.oxfmtrc.json',
	'100644 blob acc\tREADME.md',
	'100644 blob add\tLICENSE',
	'040000 tree bbb\t.changeset',
	'040000 tree ccc\tapps',
	'040000 tree ddd\tinternal',
	'040000 tree eee\tpackages',
	'100644 blob fff\tpackage.json'
];

test("check is remembered under the root entries its own steps read, internal/ included (#1531), and never the lint job's", () => {
	assert.deepEqual(check_root_inputs(TREE, INPUTS), [
		'040000 tree ddd\tinternal',
		'100644 blob fff\tpackage.json'
	]);
});

test('a change only under internal/ changes what check was remembered under (#1531)', () => {
	const after = TREE.map((l) => l.replace('ddd\tinternal', 'ddd2\tinternal'));
	assert.notDeepEqual(check_root_inputs(after, INPUTS), check_root_inputs(TREE, INPUTS));
});

test('a change only to the lint or format config, or the root Markdown, leaves check remembered', () => {
	const after = TREE.map((l) => l.replace(/(aaa|abb|acc)\t/, '$1x\t'));
	assert.deepEqual(check_root_inputs(after, INPUTS), check_root_inputs(TREE, INPUTS));
});

test('a PR of only Markdown, changesets or other workflows runs the lint job alone', () => {
	assert.equal(
		cheap_plan(['README.md', '.changeset/x.md', '.github/workflows/dst.yml'], INPUTS),
		'lint'
	);
	assert.equal(cheap_plan(['internal/sim/src/gen.ts'], INPUTS), 'affected');
	assert.equal(cheap_plan(['README.md', 'packages/core/src/x.ts'], INPUTS), 'affected');
});

test("a file some turbo task reads is never inert: the skill a package's check reads, a package's README, turbo's cache epoch", () => {
	for (const f of [
		'.claude/skills/ogygia/SKILL.md',
		'packages/core/README.md',
		'.github/turbo-cache-epoch'
	])
		assert.notEqual(cheap_plan([f], INPUTS), 'lint', f);
});

test("every file a PR of which plans lint alone is no turbo task's input", () => {
	const files = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean);
	const inert = files.filter((f) => cheap_plan([f], INPUTS) === 'lint');
	assert.ok(inert.includes('README.md') && inert.some((f) => f.startsWith('.changeset/')));
	const rescued = files.filter((f) => cheap_plan([f], new Set()) === 'lint' && INPUTS.has(f));
	assert.ok(rescued.length > 0, 'turbo inputs rescue files that would otherwise plan lint alone');
	for (const f of rescued) assert.notEqual(cheap_plan([f], INPUTS), 'lint', f);
	assert.deepEqual(
		inert.filter(
			(f) =>
				/^packages\/[^/]+\/README\.md$/.test(f) ||
				f.startsWith('internal/notes/flows/') ||
				f === 'internal/notes/FORMAL.md'
		),
		[]
	);
});

test('a PR that changes only the CI graph (its workflows or scripts) plans every job, cache hits included (#1926)', () => {
	for (const f of [
		'.github/workflows/e2e.yml',
		'.github/workflows/e2e-slice.yml',
		'.github/scripts/ci-plan.ts',
		'.github/scripts/built-no-eval.ts',
		'turbo.json'
	])
		assert.equal(cheap_plan([f], INPUTS), 'everything', f);
	assert.equal(cheap_plan(['.github/workflows/e2e.yml', 'README.md'], INPUTS), 'everything');
	assert.equal(
		cheap_plan(['.github/workflows/e2e.yml', 'packages/core/src/x.ts'], INPUTS),
		'everything'
	);
	const tasks = [
		{ taskId: 'a#e2e', status: 'HIT' },
		{ taskId: 'b#e2e', status: 'MISS' }
	];
	assert.deepEqual(to_run(tasks, 'everything'), tasks);
	assert.deepEqual(to_run(tasks, 'affected'), [tasks[1]]);
	assert.deepEqual(turbo_scope('everything'), []);
	assert.deepEqual(turbo_scope('affected'), ['--affected']);
});

test('the formal rig job runs nightly and when the formal area, a rig, or the server rig’s, the router rig’s or the devtools dock rig’s code changes, not for the rest of the browser runtime', () => {
	for (const f of [
		'internal/formal/designs/RegionWake.tla',
		'internal/formal/src/rigs.ts',
		'packages/core/test/browser/formal-rig.ts',
		'packages/core/test/browser/formal-region-wake-apart.test.ts',
		'packages/core/test/browser/formal-region-wake-forks.test.ts',
		'packages/core/test/formal-kept-facts-rig.ts',
		'packages/core/test/formal-kept-facts-apart.test.ts',
		'packages/core/src/server/kept-facts.ts',
		'packages/core/src/server/render-cache.ts',
		'packages/core/src/server/read-trace.ts',
		'packages/core/test/formal-render-cache-rig.ts',
		'packages/core/test/formal-render-cache-apart.test.ts',
		'packages/core/src/runtime/frame-nav.ts',
		'packages/core/src/runtime/frame-store.ts',
		'packages/core/src/runtime/html-sink.ts',
		'packages/core/src/runtime/region-endpoint-url.ts',
		'packages/core/src/runtime/session.ts',
		'packages/core/src/events/bus.ts',
		'packages/core/src/server/stream-regions.ts',
		'packages/core/src/frame.ts',
		'packages/core/src/batches.ts',
		'packages/core/src/policies.ts',
		'packages/core/src/wire-markup.ts',
		'packages/core/src/ref-watch.ts',
		'packages/core/test/formal-batch-stream-rig.ts',
		'packages/core/test/formal-batch-stream-apart.test.ts',
		'packages/core/src/runtime/schedule.ts',
		'packages/core/test/formal-hydrate-drain-rig.ts',
		'packages/core/test/formal-hydrate-drain-apart.test.ts',
		'packages/core/src/server/vary-store.ts',
		'packages/core/src/server/vary-commit.ts',
		'packages/core/test/formal-vary-tree-rig.ts',
		'packages/core/test/formal-vary-tree-apart.test.ts',
		'packages/core/src/plugin/owners.ts',
		'packages/core/src/plugin/reads.ts',
		'packages/core/src/server/request-model.ts',
		'packages/core/src/server/verdict.ts',
		'packages/core/src/server/view.ts',
		'packages/core/src/server/islands-endpoint.ts',
		'packages/core/test/formal-view-rig.ts',
		'packages/core/test/formal-view-apart.test.ts',
		'packages/core/test/formal-vary-rig.ts',
		'packages/core/test/formal-verdict-apart.test.ts',
		'packages/core/src/runtime/hole-retries.ts',
		'packages/core/test/formal-page-retry-rig.ts',
		'packages/core/test/formal-page-retry-apart.test.ts',
		'packages/core/src/runtime/entry-locations.ts',
		'packages/core/src/runtime/import-again.ts',
		'packages/core/src/runtime/code-origins.ts',
		'packages/core/test/formal-island-code-load-rig.ts',
		'packages/core/test/formal-island-code-load-apart.test.ts',
		'packages/core/src/server/page-facts.ts',
		'packages/core/test/formal-page-lookup-rig.ts',
		'packages/core/test/formal-page-lookup-apart.test.ts',
		'packages/flags/src/session.ts',
		'packages/flags/src/instance.ts',
		'packages/flags/test/formal-batch-ask-rig.ts',
		'packages/flags/test/formal-batch-ask-apart.test.ts',
		'packages/flags/src/model.ts',
		'packages/flags/src/pure-core.ts',
		'packages/flags/src/pure.ts',
		'packages/flags/src/stored.ts',
		'packages/flags/src/overrides.ts',
		'packages/flags/src/builtins.ts',
		'packages/flags/src/testing.ts',
		'packages/flags/test/formal-experiment-floor-rig.ts',
		'packages/flags/test/formal-first-visit-race-rig.ts',
		'packages/flags/test/formal-stored-assignment-forks.test.ts',
		'packages/flags/test/formal-flag-decide-rig.ts',
		'packages/flags/test/formal-flag-decide-apart.test.ts',
		'packages/flags/vitest.config.ts',
		'packages/image/src/vite/build-end.ts',
		'packages/image/test/formal-image-build-end-rig.ts',
		'packages/image/test/formal-image-build-end-apart.test.ts',
		'packages/image/vitest.config.ts',
		'packages/content/src/collection-base.ts',
		'packages/content/src/factory.ts',
		'packages/content/test/formal-content-collection-rig.ts',
		'packages/content/test/formal-content-collection-apart.test.ts',
		'packages/content/vitest.config.ts',
		'packages/postrender/src/edge/walk.ts',
		'packages/postrender/src/kvs.ts',
		'packages/postrender/src/edge/cloudflare-half.ts',
		'packages/postrender/test/formal-edge-walk-rig.ts',
		'packages/postrender/test/formal-page-fresh-rig.ts',
		'packages/postrender/test/formal-page-fresh-apart.test.ts',
		'packages/postrender/src/fresh.ts',
		'packages/postrender/src/views.ts',
		'packages/postrender/src/edge/record.ts',
		'packages/postrender/test/formal-kvs-publish-apart.test.ts',
		'packages/postrender/src/page-backend.ts',
		'packages/postrender/test/formal-stored-page-rig.ts',
		'packages/postrender/test/formal-stored-page-apart.test.ts',
		'packages/postrender/src/backends/redis.ts',
		'packages/postrender/src/backends/cloudflare-kv.ts',
		'packages/postrender/test/redis-fake.ts',
		'packages/postrender/test/formal-tag-index-forks.test.ts',
		'packages/postrender/test/formal-tag-index-rig.ts',
		'packages/postrender/test/formal-tag-index-apart.test.ts',
		'packages/postrender/vitest.config.ts',
		'packages/router/src/stream.ts',
		'packages/router/src/router.ts',
		'packages/router/src/respond.ts',
		'packages/core/src/server/late-wire.ts',
		'packages/core/src/messages/server.ts',
		'packages/core/src/markup-walk.ts',
		'packages/core/src/escape.ts',
		'packages/core/src/plugin/request-scope.ts',
		'packages/router/test/formal-late-stream-rig.ts',
		'packages/router/test/formal-late-stream-apart.test.ts',
		'packages/router/vitest.config.ts',
		'packages/core/src/server/render-page.ts',
		'packages/core/src/hooks.ts',
		'packages/core/src/runtime/router.ts',
		'packages/core/src/runtime/router-nav.ts',
		'packages/core/src/runtime/soft-refresh.ts',
		'packages/core/src/runtime/form-continuity.ts',
		'packages/core/src/runtime/navigation.ts',
		'packages/core/src/runtime/seeds.ts',
		'packages/core/src/runtime/session.ts',
		'packages/core/src/runtime/boot-link.ts',
		'packages/core/src/runtime/lazy-link.ts',
		'packages/rewrite/src/restore.ts',
		'packages/core/test/browser/formal-navigation-rig.ts',
		'packages/core/test/browser/formal-navigation-forks.test.ts',
		'packages/core/test/browser/formal-history-rig.ts',
		'packages/core/test/browser/formal-history-forks.test.ts',
		'packages/core/test/browser/formal-history-apart.test.ts',
		'packages/core/test/browser/formal-history-place-rig.ts',
		'packages/core/test/browser/formal-history-place-forks.test.ts',
		'packages/core/test/browser/formal-history-place-apart.test.ts',
		'packages/core/test/browser/formal-soft-refresh-rig.ts',
		'packages/core/test/browser/formal-soft-refresh-forks.test.ts',
		'packages/core/test/browser/formal-soft-refresh-apart.test.ts',
		'packages/core/test/browser/formal-form-continuity-rig.ts',
		'packages/core/test/browser/formal-form-continuity-forks.test.ts',
		'packages/core/test/browser/formal-form-continuity-apart.test.ts',
		'packages/core/test/browser/formal-page-sheets-rig.ts',
		'packages/core/test/browser/formal-page-sheets-forks.test.ts',
		'packages/core/test/browser/formal-page-sheets-apart.test.ts',
		'packages/core/test/browser/formal-devtools-dock-rig.ts',
		'packages/core/test/browser/formal-devtools-dock-forks.test.ts',
		'packages/core/test/browser/formal-devtools-dock-apart.test.ts',
		'packages/devtools/src/devtools/ui.ts',
		'packages/devtools/src/devtools/ui-app.ts',
		'packages/devtools/src/devtools/Devtools.svelte',
		'packages/devtools/src/devtools/PageTab.svelte',
		'packages/devtools/src/devtools/page.ts',
		'packages/devtools/src/devtools/hook-record.ts',
		'packages/devtools/src/devtools/hook-entries.ts',
		'packages/devtools/src/profiler/amondin.ts',
		'packages/devtools/src/profiler/amondin-standalone.ts',
		'packages/insights/src/page-insights.ts',
		'packages/core/test/browser/formal-scroll-hold-rig.ts',
		'packages/core/test/browser/formal-scroll-hold-forks.test.ts',
		'packages/core/test/browser/formal-scroll-hold-apart.test.ts',
		'packages/core/test/browser/formal-region-hole-rig.ts',
		'packages/core/test/browser/formal-region-hole-forks.test.ts',
		'packages/core/test/browser/formal-region-hole-apart.test.ts',
		'packages/core/test/browser/formal-live-tick-rig.ts',
		'packages/core/test/browser/formal-live-tick-forks.test.ts',
		'packages/core/test/browser/formal-live-tick-apart.test.ts',
		'packages/core/test/browser/fixtures/rig-hooks.ts',
		'packages/core/test/browser/fixtures/RigProbe.svelte',
		'packages/core/test/browser/setup.ts',
		'packages/core/vitest.config.ts',
		'packages/federation/src/peer.ts',
		'packages/federation/src/mount.ts',
		'packages/federation/src/serve.ts',
		'packages/federation/test/formal-peer-mount-rig.ts',
		'packages/federation/test/formal-peer-mount-forks.test.ts',
		'packages/federation/src/federate.ts',
		'packages/federation/src/hop.ts',
		'packages/federation/test/formal-thaw-notices-rig.ts',
		'packages/federation/test/formal-thaw-notices-apart.test.ts',
		'packages/federation/test/formal-deploy-thaw-forks.test.ts',
		'packages/postrender/src/deploy.ts',
		'packages/postrender/src/postrender.ts',
		'packages/federation/src/peer-probe.ts',
		'packages/federation/test/formal-peer-probe-rig.ts',
		'packages/federation/test/formal-peer-endpoint-apart.test.ts',
		'packages/federation/vitest.config.ts',
		'packages/machine/src/outbox.ts',
		'packages/machine/test/formal-queue-rig.ts',
		'packages/machine/test/formal-queue-forks.node.test.ts',
		'packages/machine/src/flights-full.ts',
		'packages/machine/src/flight.ts',
		'packages/machine/test/formal-flights-keys-rig.ts',
		'packages/machine/test/formal-flights-keys-apart.node.test.ts',
		'packages/machine/test/formal-queue-rules-rig.ts',
		'packages/machine/test/formal-queue-rules-apart.node.test.ts',
		'packages/machine/vitest.config.ts'
	])
		assert.equal(formal_rig_job('pull_request', 'affected', [f]), true, f);
	for (const f of [
		'packages/core/src/runtime/core.ts',
		'packages/core/src/runtime/hydrate-core.ts',
		'packages/core/src/server/render.ts',
		'packages/core/test/browser/x.test.ts',
		'packages/core/test/render-page-kept.test.ts',
		'packages/federation/test/thaw-send.test.ts',
		'packages/devtools/src/devtools/LensTab.svelte',
		'packages/machine/test/random.test.ts'
	])
		assert.equal(formal_rig_job('pull_request', 'affected', [f]), false, f);
	assert.equal(
		formal_rig_job('pull_request', 'affected', [
			'packages/core/src/runtime/core.ts',
			'internal/formal/src/run.ts'
		]),
		true
	);
	assert.equal(formal_rig_job('schedule', 'affected', []), true);
	assert.equal(formal_rig_job('push', 'everything', []), true);
	assert.equal(formal_rig_job('push', 'affected', []), false);
});

/** The jobs `job` in e2e.yml waits for (its `needs:`: one job, or a list on one line or wrapped by the formatter). */
function needs_of(job: string): string[] {
	const yml = readFileSync(new URL('../workflows/e2e.yml', import.meta.url), 'utf8');
	const at = yml.indexOf(`\n  ${job}:\n`);
	assert.ok(at >= 0, `e2e.yml has a ${job} job`);
	const line = /\n {4}needs:\s*(?:\[([^\]]*)\]|(\S+))/.exec(yml.slice(at));
	assert.ok(line, `${job} says what it waits for`);
	return (line[1] ?? line[2]!)
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean);
}

test('the formal rig waits for check, so check takes the runners first, and ci ok waits for the formal rig', () => {
	assert.ok(needs_of('formal-rig').includes('check'));
	assert.ok(needs_of('ci-ok').includes('formal-rig'));
});

test('the vary tree rig runs in its own job whenever the formal rig runs, with no browser, and ci ok waits for it', () => {
	const yml = readFileSync(new URL('../workflows/e2e.yml', import.meta.url), 'utf8');
	const job_of = (name: string) => {
		const at = yml.indexOf(`\n  ${name}:\n`);
		assert.ok(at >= 0, `e2e.yml has a ${name} job`);
		const end = yml.slice(at + 1).search(/\n\n {2}(#|[\w-]+:\n)/);
		return yml.slice(at, end < 0 ? undefined : at + 1 + end);
	};
	const rig = job_of('formal-rig');
	const vary = job_of('formal-vary-tree-rig');
	assert.deepEqual(needs_of('formal-vary-tree-rig'), needs_of('formal-rig'));
	const if_of = (job: string) => /\n {4}if: (.*)\n/.exec(job)?.[1];
	assert.equal(if_of(vary), if_of(rig));
	assert.ok(vary.includes('formal-vary-tree-forks.test.ts formal-vary-tree-apart.test.ts'));
	assert.ok(!rig.includes('formal-vary-tree-'), 'the formal rig no longer walks the vary tree');
	assert.ok(!vary.includes('playwright'), 'the vary tree rig needs no browser');
	assert.ok(needs_of('ci-ok').includes('formal-vary-tree-rig'));
});

test('the formal rig runs in six parts, the last walking each design at its own sizes alone, and every core server rig runs in some part', () => {
	const yml = readFileSync(new URL('../workflows/e2e.yml', import.meta.url), 'utf8');
	const at = yml.indexOf('\n  formal-rig:\n');
	const rig = yml.slice(at, yml.indexOf('\n  formal-vary-tree-rig:\n', at));
	assert.ok(rig.includes('shard: [1, 2, 3, 4, 5, 6]'));
	assert.ok(rig.includes('name: formal rig (chromium ${{ matrix.shard }}/6)'));
	for (const row of rig.match(/OGYGIA_FORMAL_RIG_SHARD: .*/g) ?? [])
		assert.equal(row, 'OGYGIA_FORMAL_RIG_SHARD: ${{ matrix.shard }}/6');
	for (const row of rig.match(/matrix\.shard == \d+/g) ?? [])
		assert.ok(Number(row.slice('matrix.shard == '.length)) < 6, `${row} is not the last part`);
	const dir = new URL('../../packages/core/test/', import.meta.url);
	const files = readdirSync(dir).filter(
		(f) => /^formal-.*-(forks|apart)\.test\.ts$/.test(f) && !f.startsWith('formal-vary-tree-')
	);
	assert.ok(files.length > 20);
	for (const file of files)
		assert.ok(rig.includes(file), `${file} runs in some part of the formal rig`);
});

test("ExperimentFloor's walks, forks and walks told apart run beside the vary tree rig, every bug in some part, and never in the flags' check", () => {
	const yml = readFileSync(new URL('../workflows/e2e.yml', import.meta.url), 'utf8');
	const at = yml.indexOf('\n  formal-vary-tree-rig:\n');
	const rig_at = yml.indexOf('\n  formal-rig:\n');
	const vary = yml.slice(at, yml.indexOf('\n  size:\n', at));
	const rig = yml.slice(rig_at, at);
	const step = (job: string, run: string) => {
		const i = job.indexOf(`run: pnpm exec vitest run ${run}\n`);
		assert.ok(i >= 0, `a step runs ${run}`);
		return job.slice(job.lastIndexOf('- name:', i), job.indexOf('\n\n', i));
	};
	const shares = step(
		vary,
		'formal-experiment-floor-forks.test.ts formal-experiment-floor-apart.test.ts'
	);
	assert.ok(!shares.includes('if:'), 'every part takes its share of the bugs');
	assert.ok(shares.includes('OGYGIA_FORMAL_RIG_SHARD: ${{ matrix.shard }}/4'));
	assert.match(step(vary, 'formal-experiment-floor.test.ts'), /OGYGIA_FORMAL_RIG: '1'/);
	assert.ok(!rig.includes('formal-experiment-floor'), 'the formal rig runs them no longer');
	const config = readFileSync(
		new URL('../../packages/flags/vitest.config.ts', import.meta.url),
		'utf8'
	);
	const files = /const FORMAL_RIG_FILES = \[([^\]]*)\]/.exec(config)?.[1] ?? '';
	for (const file of ['', '-forks', '-apart']) {
		assert.ok(
			files.includes(`'test/formal-experiment-floor${file}.test.ts'`),
			`check leaves out formal-experiment-floor${file}`
		);
	}
});

test("the formal models and the runner's tests run in CI side by side, ci ok waits for both, and a red formal job is never hidden by check's remembered pass", () => {
	const yml = readFileSync(new URL('../workflows/e2e.yml', import.meta.url), 'utf8');
	const plan = readFileSync(new URL('./ci-plan.ts', import.meta.url), 'utf8');
	const job_of = (name: string, next: string) => {
		const at = yml.indexOf(`\n  ${name}:\n`);
		assert.ok(at >= 0, `e2e.yml has a ${name} job`);
		return yml.slice(at, yml.indexOf(`\n  ${next}:\n`, at));
	};
	const models = job_of('formal', 'formal-runner');
	const runner = job_of('formal-runner', 'formal-pass');
	const pass = job_of('formal-pass', 'formal-rig');
	for (const job of [models, runner]) {
		assert.match(job, /\n {4}needs: plan\n/);
		assert.match(job, /\n {4}if: needs\.plan\.outputs\.check == 'true'\n/);
		assert.match(job, /run: pnpm install --frozen-lockfile\n/);
	}
	assert.match(models, /run: \|\n\s+pnpm run formal\n/);
	assert.ok(!models.includes('--filter=ogygia-internal-formal'));
	assert.ok(!runner.includes('pnpm run formal'));
	// the pass is remembered only by a job that waits for both, and only when both passed
	assert.ok(needs_of('formal-pass').includes('formal'));
	assert.ok(needs_of('formal-pass').includes('formal-runner'));
	assert.match(pass, /key: formal-pass-\$\{\{ needs\.plan\.outputs\.check_hash \}\}\n/);
	assert.ok(!models.includes('formal-pass-') && !runner.includes('formal-pass-'));
	assert.ok(!/\n {4}if: .*(always|failure|cancelled)\(/.test(pass));
	assert.ok(plan.includes('!passed(`formal-pass-${check_hash}`)'));
	for (const job of ['formal', 'formal-runner', 'formal-pass']) {
		assert.ok(needs_of('ci-ok').includes(job), `ci ok waits for ${job}`);
	}
});

test("the formal runner's tests run in four shards, each with a step and a test limit that end a stall by name", () => {
	const yml = readFileSync(new URL('../workflows/e2e.yml', import.meta.url), 'utf8');
	const at = yml.indexOf('\n  formal-runner:\n');
	assert.ok(at >= 0, 'e2e.yml has a formal-runner job');
	const job = yml.slice(at, yml.indexOf('\n\n  #', at + 1));
	const shards = /\n {8}shard: \[([^\]]*)\]\n/
		.exec(job)?.[1]
		?.split(',')
		.map((s) => Number(s.trim()));
	assert.deepEqual(shards, [1, 2, 3, 4], 'the shards are 1 to 4, each on a runner of its own');
	const job_minutes = Number(/\n {4}timeout-minutes: (\d+)\n/.exec(job)?.[1]);
	const command = /\n {10}(node --test [^\n]*)\n/.exec(job)?.[1];
	const step_minutes = /\n {8}timeout-minutes: (\d+)$/.exec(job)?.[1];
	assert.ok(command && step_minutes, 'the tests run in a step of their own, with its own limit');
	assert.match(
		job,
		/while sleep \d+; do [^\n]*ps -eo /,
		'a heartbeat shows what the runner is doing while a file runs'
	);
	assert.ok(
		command.includes(`--test-shard=\${{ matrix.shard }}/${shards!.length}`),
		'each shard takes its part of the files'
	);
	assert.ok(command.includes('test/*.test.ts'), 'the shards split every test file');
	const limit = /--test-timeout=(\d+)/.exec(command)?.[1];
	assert.ok(limit, 'a test that never ends fails by its name');
	assert.ok(Number(limit) / 60_000 < Number(step_minutes), 'a test limit ends before its step');
	assert.ok(Number(step_minutes) < job_minutes, 'the step ends before the job');
	assert.ok(job_minutes < 30, 'a job that stalls is cancelled well before the old 30 minute cap');
	assert.ok(command.includes('--test-reporter=spec'), 'each file shows as it ends');
	assert.ok(!job.includes('turbo run check'), 'a turbo task shows nothing until it ends');
	assert.ok(needs_of('ci-ok').includes('formal-runner'));
});

test('the anumana models run in CI on Node 26 whenever check runs, and ci ok waits for them', () => {
	const yml = readFileSync(new URL('../workflows/e2e.yml', import.meta.url), 'utf8');
	const at = yml.indexOf('\n  anumana:\n');
	assert.ok(at >= 0, 'e2e.yml has an anumana job');
	const job = yml.slice(at, yml.indexOf('\n\n  #', at + 1));
	assert.match(job, /\n {4}if: needs\.plan\.outputs\.check == 'true'\n/);
	assert.match(job, /\n {4}timeout-minutes: 30\n/);
	assert.match(job, /\n {10}node-version: '26\.4'\n/);
	assert.match(job, /run: pnpm exec vitest run --project anumana --no-file-parallelism\n/);
	assert.match(job, /\n {10}OGYGIA_ANUMANA: '1'$/);
	assert.ok(needs_of('ci-ok').includes('anumana'));
});

test('the e2e slices run every package with an e2e suite exactly once per engine', () => {
	const packages = e2e_packages();
	assert.ok(packages.includes('palaestra') && packages.includes('@ogygia/image'));
	for (const name of packages) {
		const filters = new Set(
			E2E_SLICES.filter((s) => slice_takes(s.filter, name)).map((s) => s.filter)
		);
		assert.equal(filters.size, 1, `${name} is run by ${filters.size} slice filters`);
	}
});

test('a new package with an e2e suite lands in the rest; one a slice names runs only there', () => {
	const root = mkdtempSync(join(tmpdir(), 'e2e-packages-'));
	writeFileSync(
		join(root, 'pnpm-workspace.yaml'),
		dedent`
			packages:
			  - 'packages/*'
			  - 'apps/*'
			  - '!apps/lab'
		`
	);
	const pkg = (dir: string, name: string, e2e: boolean) => {
		mkdirSync(join(root, dir), { recursive: true });
		writeFileSync(
			join(root, dir, 'package.json'),
			JSON.stringify({ name, scripts: e2e ? { e2e: 'playwright test' } : {} })
		);
	};
	pkg('packages/fresh', '@ogygia/fresh', true);
	pkg('packages/quiet', '@ogygia/quiet', false);
	pkg('apps/docs', 'docs', true);
	pkg('apps/lab', 'lab', true);
	assert.deepEqual(e2e_packages(root), ['@ogygia/fresh', 'docs']);
	const by = (name: string) => [
		...new Set(E2E_SLICES.filter((s) => slice_takes(s.filter, name)).map((s) => s.id))
	];
	assert.deepEqual(by('@ogygia/fresh'), ['rest']);
	assert.deepEqual(by('docs'), ['docs']);
	assert.equal(slice_takes('--filter=!a --filter=!b', 'c'), true);
	assert.equal(slice_takes('--filter=!a --filter=!b', 'a'), false);
	assert.equal(slice_takes('--filter=a', 'b'), false);
});

test('a version PR is planned like any PR: its new versions can expire a tombstone (0.19.0)', () => {
	const run = spawnSync(process.execPath, [fileURLToPath(new URL('ci-plan.ts', import.meta.url))], {
		encoding: 'utf8',
		env: {
			PATH: process.env.PATH,
			EVENT: 'pull_request',
			BASE_SHA: 'HEAD',
			HEAD_REF: 'changeset-release/main'
		}
	});
	assert.equal(run.status, 0, run.stderr);
	assert.doesNotMatch(run.stdout, /version PR/);
	assert.match(run.stdout, /the lint job checks them/);
	const bump = ['packages/ogygia/package.json', 'packages/ogygia/CHANGELOG.md', '.changeset/x.md'];
	assert.equal(cheap_plan(bump, INPUTS), 'affected');
});

test("check's remembered pass is keyed by the runner it runs on: a pass on the self-hosted runner never skips GitHub's", () => {
	const tasks = [{ taskId: 'a#check', hash: 'h1' }];
	assert.notDeepEqual(
		check_hash_parts('spare-mac', ['t'], tasks),
		check_hash_parts('ubuntu-latest', ['t'], tasks)
	);
	assert.deepEqual(check_hash_parts('ubuntu-latest', ['t'], tasks), [
		'runner ubuntu-latest',
		't',
		'a#check:h1'
	]);
});

test("the root check script's flags are read only when they are plain words: a quote, $, &&, ; or | throws, as splitting on spaces would plan other tasks than the shell runs (#2677)", () => {
	const root = mkdtempSync(join(tmpdir(), 'check-args-'));
	const args = (check: string) => {
		writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { check } }));
		return () => check_args(root);
	};
	assert.deepEqual(args('turbo run check --filter=./packages/* --filter=./apps/*')(), [
		'--filter=./packages/*',
		'--filter=./apps/*'
	]);
	for (const check of [
		"turbo run check --filter='./packages/*'",
		'turbo run check --filter="./apps/*"',
		'turbo run check --filter=$PKGS',
		'turbo run check --filter=./apps/* && node x.ts',
		'turbo run check --filter=./apps/*; node x.ts',
		'turbo run check --filter=./apps/* | tee out'
	])
		assert.throws(args(check), /plain/, check);
});
