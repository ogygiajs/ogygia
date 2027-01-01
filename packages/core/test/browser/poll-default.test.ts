import { expect, test } from 'vitest';

/** Longer than the 5 s a wait with no time of its own once had: a busy runner's first navigation or
 *  history step took that long (#3263). */
const LATE_MS = 6_000;

test('a wait with no time of its own (expect.poll) gives up only at a hang: it still sees what lands after six seconds (#3263)', async () => {
	let landed = false;
	const timer = setTimeout(() => (landed = true), LATE_MS);
	try {
		await expect.poll(() => landed).toBe(true);
	} finally {
		clearTimeout(timer);
	}
});
