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
