// A NAVIGATION CLAIMS AN ISLAND FILE'S LATE SHEET ONLY FOR A REGION ON THE PAGE THAT RUNS THE FILE
// (#3091). A listed sheet that comes after its file loaded is claimed when a navigation reads the
// head. A kept region lives on through navigations, so its file's sheet is claimed on any page it
// lives on; a file no region on the page runs claims nothing there.
import { scope } from '@ogygia/machine';
import { afterEach, expect, it } from 'vitest';
import { connected_regions } from '../../src/runtime/connected.ts';
import {
	note_code_sheets,
	sheets_in_use,
	use_code_sheets
} from '../../src/runtime/region-sheets.ts';
import { runtime_session } from '../../src/runtime/session.ts';

const added: Element[] = [];
let page = scope();
afterEach(() => {
	page.close();
	page = scope();
	for (const el of added.splice(0)) el.remove();
	runtime_session.reset();
});

const sheet_link = (path: string): HTMLLinkElement => {
	const l = document.createElement('link');
	l.rel = 'stylesheet';
	l.href = new URL(path, location.href).href;
	added.push(l);
	return l;
};

/** A region on the page that stays through navigations (outside the body a swap replaces). */
function kept_region(): Element {
	const region = document.createElement('ogygia-region');
	document.documentElement.append(region);
	added.push(region);
	connected_regions.add(region, page);
	return region;
}

it('a kept region does not claim, on a later page, the sheet of a file that page does not run', async () => {
	await note_code_sheets(
		'/test/browser/fixtures/claim-not-run.js',
		Promise.resolve({ __og_css: ['./claim-not-run.css'] })
	);
	const kept = { __og_css: ['./claim-kept-never.css'] };
	await note_code_sheets('/test/browser/fixtures/claim-kept.js', Promise.resolve(kept));
	use_code_sheets(kept_region(), kept);
	runtime_session.reset();
	const other = sheet_link('/test/browser/fixtures/claim-not-run.css');
	document.head.append(other);
	sheets_in_use();
	expect(other.hasAttribute('data-ogygia-region-css')).toBe(false);
});

it('a listed sheet that comes on a later page is claimed at the next navigation while a region of its file is on the page', async () => {
	const module = { __og_css: ['./claim-later.css'] };
	await note_code_sheets('/test/browser/fixtures/claim-later.js', Promise.resolve(module));
	use_code_sheets(kept_region(), module);
	runtime_session.reset();
	const came = sheet_link('/test/browser/fixtures/claim-later.css');
	document.head.append(came);
	sheets_in_use();
	expect(came.hasAttribute('data-ogygia-region-css')).toBe(true);
});

it('a sheet its file’s code adds after the file’s last region left stays the page’s third party’s', async () => {
	const module = { __og_css: ['./claim-left.css'] };
	await note_code_sheets('/test/browser/fixtures/claim-left.js', Promise.resolve(module));
	const region = kept_region();
	use_code_sheets(region, module);
	region.remove();
	const came = sheet_link('/test/browser/fixtures/claim-left.css');
	document.head.append(came);
	sheets_in_use();
	expect(came.hasAttribute('data-ogygia-region-css')).toBe(false);
	expect(runtime_session.page_head.has(came)).toBe(false);
});
