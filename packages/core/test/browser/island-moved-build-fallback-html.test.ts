// An island whose page outlived its build, whose old file the host answers with its fallback HTML
// (a 200). The island wakes on the current build's file, and the page says no reload (#3180's
// review: the 2xx first load was asked for again, got stuck and said so, and then the recovery woke
// the island).
import { expect, test } from 'vitest';
import { fresh_name, wakes_on_current_build } from './_moved-build.ts';

test('an island whose old build’s file the host answers with its fallback HTML wakes on the current build, and the page says no reload', async () => {
	const { said, heard } = await wakes_on_current_build(fresh_name('html'));
	expect(said.filter((s) => s.includes('chunk_reload_needed'))).toEqual([]);
	expect(heard).toEqual([]);
}, 30_000);
