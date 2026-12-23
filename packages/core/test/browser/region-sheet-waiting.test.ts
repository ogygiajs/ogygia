// THE SHEETS AN ANSWER WAITS FOR ARE ITS REGION'S (#3119). While a region waits to paint an answer,
// the sheets that answer brought count as the region's (runtime/region-sheets.ts `wait_on_sheets`),
// so a navigation's release keeps them. The hold ends when the answer is ready to paint (it then
// paints, and `use_sheets` lists them) or never will, and a newer answer of the region takes its
// place. A sheet a navigation took out between the answer being ready and its paint goes back.
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { commands } from 'vitest/browser';
import { rootLife, STALE, type Life } from '@ogygia/machine';
import { it_with_network_routes } from './_browsers.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { region_fragment, take_answer, type RegionAnswer } from '../../src/runtime/core.ts';
import { vouch_page_html } from '../../src/runtime/html-sink.ts';
import { connected_regions } from '../../src/runtime/connected.ts';
import { release_head_nodes } from '../../src/runtime/head-release.ts';
import { sheets_in_use } from '../../src/runtime/region-sheets.ts';

declare module 'vitest/browser' {
	interface BrowserCommands {
		hold_downloads(path: string): Promise<void>;
		keep_downloads(path: string): Promise<void>;
	}
}

const SHEET = '/test/browser/fixtures/region-sheet.css';
const MISSING = '/region-sheet-waiting-missing.css';
let href = SHEET;
const linked = (to: string) =>
	`<link rel="stylesheet" href="${to}" data-ogygia-region-css><p>answer</p>`;
const ours = () =>
	document.head.querySelectorAll(`link[href^="${SHEET}"], link[href="${MISSING}"]`);
const used = () => [...sheets_in_use().used].map((s) => s.getAttribute('href'));
const settled = (p: Promise<unknown>) => {
	let done = false;
	void p.then(() => (done = true));
	return () => done;
};
const tick = (ms = 80) => new Promise((r) => setTimeout(r, ms));

let region: HTMLElement;
let region_life: Life;
const answer_for = (html: string, owner: Life = region_life): RegionAnswer =>
	region_fragment(vouch_page_html(html), region, owner);

beforeEach(() => {
	href = `${SHEET}?${Math.random().toString(36).slice(2)}`;
	vi.stubEnv('DEV', false);
	init(link_boot());
	region = document.createElement('section');
	document.body.append(region);
	region_life = rootLife();
	connected_regions.add(region, region_life);
});
afterEach(async () => {
	vi.unstubAllEnvs();
	await commands.keep_downloads(SHEET);
	await commands.keep_downloads(MISSING);
	for (const l of ours()) l.remove();
	region_life.close();
	region.remove();
});

it_with_network_routes(
	'the sheet an answer waits for is its region’s until the answer is ready, painted or not',
	async () => {
		await commands.hold_downloads(SHEET);
		const answer = answer_for(linked(href));
		const ready = settled(answer.ready);
		await tick();
		expect(ready()).toBe(false);
		expect(used(), 'the region waits for it').toContain(href);
		await commands.keep_downloads(SHEET);
		await answer.ready;
		await tick(10);
		expect(used(), 'ready and never painted: the region holds it no more').not.toContain(href);
	}
);

it_with_network_routes(
	'a region whose life ends while its answer waits holds none of its sheets, though it is still in the page',
	async () => {
		await commands.hold_downloads(SHEET);
		const owner = rootLife();
		const answer = answer_for(linked(href), owner);
		await tick();
		expect(used()).toContain(href);
		owner.close();
		expect(await answer.ready).toBe(STALE);
		expect(region.isConnected).toBe(true);
		expect(used()).not.toContain(href);
	}
);

it_with_network_routes(
	'a newer answer of the region holds its own sheets in place of the older one’s, and the older one’s end leaves them',
	async () => {
		await commands.hold_downloads(SHEET);
		await commands.hold_downloads(MISSING);
		const older = answer_for(linked(href));
		await tick();
		const newer = answer_for(linked(MISSING));
		await tick();
		expect(used(), 'only the newer answer’s sheet').toEqual([MISSING]);
		await commands.keep_downloads(SHEET);
		await older.ready;
		await tick(10);
		expect(used(), 'the older answer’s end leaves the newer hold').toEqual([MISSING]);
		await commands.keep_downloads(MISSING);
		await newer.ready;
		await tick(10);
		expect(used()).toEqual([]);
	}
);

it_with_network_routes(
	'a sheet whose download fails ends its answer’s wait, not as STALE, and the region holds it no more',
	async () => {
		await commands.hold_downloads(MISSING);
		const answer = answer_for(linked(MISSING));
		await tick();
		expect(used()).toContain(MISSING);
		await commands.keep_downloads(MISSING);
		expect(await answer.ready).not.toBe(STALE);
		await tick(10);
		expect(used()).toEqual([]);
	}
);

it_with_network_routes(
	'a region that left the page holds none of the sheets its answer waits for',
	async () => {
		await commands.hold_downloads(SHEET);
		answer_for(linked(href));
		await tick();
		expect(used()).toContain(href);
		region.remove();
		expect(used(), 'out of the document, before its teardown').not.toContain(href);
	}
);

it_with_network_routes(
	'a sheet a navigation took out after its answer was ready, before it painted, goes back as it paints',
	async () => {
		const answer = answer_for(linked(href));
		await answer.ready;
		await tick(10);
		const [sheet] = answer.sheets;
		release_head_nodes([sheet!], sheets_in_use);
		expect(sheet!.isConnected, 'no region used it: the navigation took it out').toBe(false);
		take_answer(region, answer);
		expect(ours(), 'the paint put it back, once').toHaveLength(1);
		expect(used()).toContain(href);
	}
);
