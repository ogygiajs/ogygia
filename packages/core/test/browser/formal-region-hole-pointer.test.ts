import { afterAll, beforeAll, expect, test } from 'vitest';
import { commands, userEvent } from 'vitest/browser';
import { NAME, rig_setup, rig_teardown, walks } from './formal-region-hole-rig.ts';

beforeAll(async () => {
	const over_fallback = document.createElement('div');
	over_fallback.style.cssText = 'position:fixed;left:8px;top:18px;width:40px;height:14px';
	document.body.appendChild(over_fallback);
	await userEvent.hover(over_fallback);
	over_fallback.remove();
	await rig_setup();
});
afterAll(rig_teardown);

// @why its thousand walks take seconds an engine, and more on a loaded runner, past the default test timeout (test: test/browser/formal-region-hole-pointer.test.ts › the hole takes only the design's steps while the real pointer rests where its fallback appears)
test("the hole takes only the design's steps while the real pointer rests where its fallback appears", async () => {
	const plan = await commands.formal_rig(NAME);
	expect(await walks({ ...plan, walks: plan.walks.slice(0, 1000) }, true)).toEqual([]);
}, 600_000);
