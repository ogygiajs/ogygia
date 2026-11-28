// A FEDERATED PEER'S REGION IN A PRERENDERED HOST PAGE (KIT-PUBLIC-ENV, #2221): the peer's app has its
// own copy of Kit's env module and its own reader, bound to the peer's build. The host's `env.js` is
// not its env, loaded or not, so it reads an empty env, and the warning says why: another app's.
import { afterEach, expect, test, vi } from 'vitest';
import { load_env, reader_of } from '../_stubs/boot.kit-env.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { FIXTURE_BUILD } from '../_stubs/server.kit-env.ts';

const MARK = 'b'.repeat(24);
const placed: Element[] = [];
afterEach(() => {
	for (const el of placed.splice(0)) el.remove();
	vi.restoreAllMocks();
});

test("a peer's region in a prerendered host page reads an empty env and says it is another app's, never that the host's env.js did not load", async () => {
	const page = document.createElement('template');
	page.innerHTML = `<script type="x" data-ogygia-runtime data-og-mark="${MARK}"></script><script type="application/ogygia-env-served" data-og-mark="${MARK}">${FIXTURE_BUILD}</script>`;
	placed.push(...page.content.children);
	document.head.prepend(...placed);
	init(link_boot());
	const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
	await load_env();
	expect(reader_of('a-peer-build').kit_env(), "the host's env.js, loaded").toEqual({});
	await expect.poll(() => said.mock.calls.flat().join(' ')).toContain('kit_env_missing');
	expect(said.mock.calls.flat().join(' ')).toContain("another app's public env");
});
