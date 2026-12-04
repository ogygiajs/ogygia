import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';

it('a rig plan drawn once is kept on disk, and read from there by the next run that asks', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'ogygia-formal-plans-'));
	process.env.OGYGIA_FORMAL_PLANS = dir;
	const { plan_for, PLANS } = await import('../src/rig-worker.ts');
	assert.equal(PLANS, dir);
	const drawn = plan_for({ name: 'RegionWake' }) as { walks: unknown[] };
	assert.ok(drawn.walks.length > 0);
	const kept = readdirSync(dir);
	assert.equal(kept.length, 1, 'one plan kept, no part left behind');
	assert.deepEqual(JSON.parse(readFileSync(join(dir, kept[0]!), 'utf8')), drawn);
	writeFileSync(join(dir, kept[0]!), JSON.stringify({ walks: ['read from disk'] }));
	assert.deepEqual(plan_for({ name: 'RegionWake' }), { walks: ['read from disk'] });
	assert.notDeepEqual(plan_for({ name: 'RegionWake', clean: [] }), { walks: ['read from disk'] });
});

it('a rig plan is kept under the checker’s version too, so a new checker draws it afresh', async () => {
	const { plan_key, CHECKER } = await import('../src/rig-worker.ts');
	const installed = JSON.parse(
		readFileSync(new URL('../node_modules/everystate/package.json', import.meta.url), 'utf8')
	).version;
	assert.equal(CHECKER, installed);
	assert.equal(plan_key({ name: 'RegionWake' }), plan_key({ name: 'RegionWake' }, installed));
	assert.notEqual(
		plan_key({ name: 'RegionWake' }),
		plan_key({ name: 'RegionWake' }, '0.0.0-other')
	);
});
