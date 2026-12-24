// AN ISLAND FILE'S SHEETS PUT NO WATCH ON THE HEAD (#3080). A listed sheet in the head when the
// file lands is claimed then; one that comes later (a dynamic import's) is claimed by the next
// navigation, which is the only thing a claim is for. Nothing observes the head meanwhile: a sheet
// that never comes, or that its code moves out of the head as it comes (the devtools dock moves its
// styles into its own root), would keep an observer for the life of the page, and the dock's
// "turned off, nothing of it is left" (#239) counts every observer on the head.
import { afterEach, expect, it, vi } from 'vitest';
import { note_code_sheets } from '../../src/runtime/region-sheets.ts';
import { runtime_session } from '../../src/runtime/session.ts';

const added: Element[] = [];
const live = new Set<MutationObserver>();
const Real = window.MutationObserver;
class Counting extends Real {
	override observe(t: Node, o?: MutationObserverInit): void {
		live.add(this);
		super.observe(t, o);
	}
	override disconnect(): void {
		live.delete(this);
		super.disconnect();
	}
}
afterEach(() => {
	window.MutationObserver = Real;
	for (const el of added.splice(0)) el.remove();
	vi.restoreAllMocks();
});

it('an island file whose listed sheet the server already put in the head leaves no head watch running', async () => {
	window.MutationObserver = Counting;
	const ssr = document.createElement('link');
	ssr.rel = 'stylesheet';
	ssr.href = new URL('/test/browser/fixtures/watch-ssr.css', location.href).href;
	document.head.appendChild(ssr);
	added.push(ssr);
	runtime_session.claim_page_head(ssr);
	await note_code_sheets(
		'/test/browser/fixtures/watch-ssr.js',
		Promise.resolve({ __og_css: ['./watch-ssr.css'] })
	);
	expect(live.size).toBe(0);
});

it('an island file whose listed sheet is not in the head yet puts no observer on the head', async () => {
	window.MutationObserver = Counting;
	await note_code_sheets(
		'/test/browser/fixtures/watch-never.js',
		Promise.resolve({ __og_css: ['./watch-never.css'] })
	);
	expect(live.size).toBe(0);
});

it('an island file whose module lists its sheets in a shape this runtime does not read says so in dev, and one with no list says nothing', async () => {
	const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
	await note_code_sheets('/test/browser/fixtures/watch-none.js', Promise.resolve({}));
	expect(said).not.toHaveBeenCalled();
	await note_code_sheets(
		'/test/browser/fixtures/watch-shape.js',
		Promise.resolve({ __og_css: { href: './x.css' } })
	);
	expect(said.mock.calls.map((c) => c.join(' ')).join('\n')).toContain('/e/island_sheets_unread');
});
