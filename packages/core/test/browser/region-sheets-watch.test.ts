// THE HEAD WATCH FOR AN ISLAND FILE'S SHEETS SETTLES (#3080). A file's listed sheet that is not in
// the head yet is watched for. The watch ends once every listed sheet has a stylesheet link,
// whoever owns it, and with the page at the latest: a sheet that never comes (a dynamic import that
// never runs) holds nothing past its page, nor past the last region that runs the file.
import { Life } from '@ogygia/machine';
import { afterEach, expect, it, vi } from 'vitest';
import { note_code_sheets, use_code_sheets } from '../../src/runtime/region-sheets.ts';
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
	runtime_session.reset();
	live.clear();
});

const sheet_link = (path: string): HTMLLinkElement => {
	const l = document.createElement('link');
	l.rel = 'stylesheet';
	l.href = new URL(path, location.href).href;
	added.push(l);
	return l;
};
const head_changed = () => new Promise((r) => setTimeout(r, 0));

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

it('a head watch for a listed sheet that never comes ends with the page', async () => {
	window.MutationObserver = Counting;
	await note_code_sheets(
		'/test/browser/fixtures/watch-never.js',
		Promise.resolve({ __og_css: ['./watch-never.css'] })
	);
	expect(live.size).toBeGreaterThan(0);
	runtime_session.reset();
	expect(live.size).toBe(0);
});

it('a head watch a region holds for a listed sheet that never comes outlives the page and ends with the region', async () => {
	window.MutationObserver = Counting;
	const module = { __og_css: ['./watch-region.css'] };
	await note_code_sheets('/test/browser/fixtures/watch-region.js', Promise.resolve(module));
	const region = new Life();
	use_code_sheets(document.createElement('ogygia-region'), module, region);
	runtime_session.reset();
	expect(live.size).toBeGreaterThan(0);
	region.close();
	expect(live.size).toBe(0);
});

it('many regions of one file waiting for its sheet share one head watch', async () => {
	window.MutationObserver = Counting;
	const module = { __og_css: ['./watch-many.css'] };
	await note_code_sheets('/test/browser/fixtures/watch-many.js', Promise.resolve(module));
	const regions = Array.from({ length: 50 }, () => new Life());
	for (const life of regions)
		use_code_sheets(document.createElement('ogygia-region'), module, life);
	expect(live.size).toBe(1);
	for (const life of regions) life.close();
	runtime_session.reset();
	expect(live.size).toBe(0);
});

it('a region whose own sheets all came holds no head watch, while another file’s sheet never comes', async () => {
	window.MutationObserver = Counting;
	await note_code_sheets(
		'/test/browser/fixtures/watch-other.js',
		Promise.resolve({ __og_css: ['./watch-other-never.css'] })
	);
	const mine = { __og_css: ['./watch-mine.css'] };
	await note_code_sheets('/test/browser/fixtures/watch-mine.js', Promise.resolve(mine));
	const region = new Life();
	use_code_sheets(document.createElement('ogygia-region'), mine, region);
	document.head.append(sheet_link('/test/browser/fixtures/watch-mine.css'));
	await head_changed();
	runtime_session.reset();
	expect(live.size).toBe(0);
	region.close();
});

it('a kept region does not claim, on a later page, the sheet of a file that page does not run', async () => {
	await note_code_sheets(
		'/test/browser/fixtures/watch-not-run.js',
		Promise.resolve({ __og_css: ['./watch-not-run.css'] })
	);
	const kept = { __og_css: ['./watch-kept-never.css'] };
	await note_code_sheets('/test/browser/fixtures/watch-kept.js', Promise.resolve(kept));
	const region = new Life();
	use_code_sheets(document.createElement('ogygia-region'), kept, region);
	runtime_session.reset();
	const other = sheet_link('/test/browser/fixtures/watch-not-run.css');
	document.head.append(other);
	await head_changed();
	expect(other.hasAttribute('data-ogygia-region-css')).toBe(false);
	region.close();
});

it('a listed sheet that came while nothing watched is claimed as soon as a region of its file wakes', async () => {
	const module = { __og_css: ['./watch-unwatched.css'] };
	await note_code_sheets('/test/browser/fixtures/watch-unwatched.js', Promise.resolve(module));
	runtime_session.reset();
	const came = sheet_link('/test/browser/fixtures/watch-unwatched.css');
	document.head.append(came);
	await head_changed();
	const region = new Life();
	use_code_sheets(document.createElement('ogygia-region'), module, region);
	expect(came.hasAttribute('data-ogygia-region-css')).toBe(true);
	region.close();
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
