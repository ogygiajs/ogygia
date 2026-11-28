// WHO CAN SET A PAGE'S PUBLIC ENV (KIT-PUBLIC-ENV): the app's own server, in a channel with the
// response's mark or as the app's `env.js`. No page global holds it: code of another app on the page (a
// federated peer's) that writes one changes nothing this app's regions read. Its own file: the forged
// global is there before anything of the app's runs.
import { afterEach, expect, test } from 'vitest';
import { stringify } from 'devalue';
import { FIXTURE_BUILD } from '../_stubs/server.kit-env.ts';

const MARK = '2'.repeat(24);
const ISLAND = '/test/browser/fixtures/reads-kit-env.ts';
const FORGED = { PUBLIC_REGION: 'forged' };
const page = globalThis as unknown as Record<symbol, unknown>;
const placed: Element[] = [];
afterEach(() => {
	for (const el of placed.splice(0)) el.remove();
});

function open(body: string): void {
	const html = document.createElement('template');
	html.innerHTML = `<script type="x" data-ogygia-runtime data-og-mark="${MARK}"></script>${body}`;
	placed.push(...html.content.children);
	document.head.prepend(...placed);
}
const reads = async (copy: string) =>
	((await import(/* @vite-ignore */ `${ISLAND}?${copy}`)) as { env: unknown }).env;

test('an env a page global carries is read by nobody, on a page with no env and on a prerendered one', async () => {
	page[Symbol.for('ogygia.kit-env')] = { [FIXTURE_BUILD]: { env: FORGED, read: true } };
	open('');
	expect(await reads('forged-none')).toEqual({});
	for (const el of placed.splice(0)) el.remove();
	const channel = stringify({ build: FIXTURE_BUILD, env: { PUBLIC_REGION: 'built' } });
	open(
		`<script type="application/ogygia-env" data-og-mark="${MARK}">${channel}</script><script type="application/ogygia-env-served" data-og-mark="${MARK}">${FIXTURE_BUILD}</script>`
	);
	expect(await reads('forged-asks')).toEqual({ PUBLIC_REGION: 'built' });
});

test('the runtime keeps no state of the env on a page global', async () => {
	delete page[Symbol.for('ogygia.kit-env')];
	const { page_env } = await import('../../src/runtime/kit-env-first.ts');
	const { kit_env } = await import('../_stubs/boot.kit-env.ts');
	kit_env();
	void page_env(document, false);
	expect(
		Object.getOwnPropertySymbols(globalThis)
			.map((s) => Symbol.keyFor(s))
			.filter((key) => key?.startsWith('ogygia.kit-env'))
	).toEqual([]);
});
