// An island whose page outlived its build, whose old file still loads (a 200) but imports a file the
// deploy took. The island wakes on the current build's file, and the page says no reload: one is
// needed only when no recovery wakes the island, and saying it here spends the page's one message
// on nothing (#3180's review: the 2xx first load was asked for again, got stuck and said so, and
// then the recovery woke the island).
import { expect, test } from 'vitest';
import { fresh_name, wakes_on_current_build } from './_moved-build.ts';

test('an island whose old build’s file still loads but imports a file the deploy took wakes on the current build, and the page says no reload', async () => {
	const { said, heard } = await wakes_on_current_build(fresh_name('dep'));
	expect(said.filter((s) => s.includes('chunk_reload_needed'))).toEqual([]);
	expect(heard).toEqual([]);
}, 30_000);
