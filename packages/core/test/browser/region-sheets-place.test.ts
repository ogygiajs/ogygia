// Region sheets go back into the head by one rule (#2583): an answer's region CSS keeps the
// answer's order, as a fresh load of the page has it, and a code sheet a navigation took out comes
// back as the same link the next page already lists, never as a second copy.
import { afterEach, expect, it } from 'vitest';
import { simulate } from '@ogygia/config/sim';
import { bootDev } from '../../src/runtime/full.ts';
import { critical_settled } from '../../src/runtime/load-scheduler.ts';
import { after_document_painted } from '../../src/runtime/schedule.ts';
import { done_parcel } from '../../src/server/stream-regions.ts';
import { _reset } from '../_frames.ts';
import { note_code_sheets, place_sheet, use_code_sheets } from '../../src/runtime/region-sheets.ts';

const added: Element[] = [];
afterEach(() => {
	for (const el of added.splice(0)) el.remove();
});

function region_style(href: string): HTMLStyleElement {
	const s = document.createElement('style');
	s.setAttribute('data-ogygia-region-css', href);
	added.push(s);
	return s;
}

const raced_styles = () =>
	Array.from(document.head.querySelectorAll('style[data-ogygia-region-css^="/race-"]'));

it('the region styles of one answer keep the answer’s order in the head', () => {
	const first = region_style('/a.css');
	const second = region_style('/b.css');
	place_sheet(first, 'style[data-ogygia-region-css="/a.css"]');
	place_sheet(second, 'style[data-ogygia-region-css="/b.css"]');
	const order = [...document.head.querySelectorAll('style[data-ogygia-region-css]')].filter((s) =>
		added.includes(s)
	);
	expect(order).toEqual([first, second]);
});

it('known limit: the region styles of two answers in flight land in the order the answers arrive, not the order they were asked (#2700)', async () => {
	bootDev();
	const asked = ['first', 'second'] as const;
	type Name = (typeof asked)[number];
	const orders = new Set<string>();
	await after_document_painted();
	await critical_settled();
	await simulate.check(
		[],
		async (sim) => {
			document.body.innerHTML = '';
			_reset();
			for (const s of raced_styles()) s.remove();
			const asked_for = new Set<Name>();
			const arrived: Name[] = [];
			const both_out = Promise.withResolvers<void>();
			sim.fetch(async (request) => {
				if (request.method === 'POST')
					return new Response(done_parcel(), { headers: { 'content-type': 'text/html' } });
				const name = asked.find((n) => request.url.includes(`race2700${n}`))!;
				asked_for.add(name);
				if (asked_for.size === 2) both_out.resolve();
				await both_out.promise;
				const html = `<style data-ogygia-region-css="/race-${name}.css">.race-${name}{color:red}</style><p data-answer>${name}</p>`;
				const answer = new Response(html, { headers: { 'content-type': 'text/html' } });
				answer.text = () =>
					sim.later(`the answer of the ${name} hole is in`, () => {
						arrived.push(name);
						return html;
					});
				return answer;
			});
			sim.finally('both answers painted', () => {
				const painted = document.querySelectorAll('ogygia-region [data-answer]').length;
				return painted === 2 ? null : `${painted} painted`;
			});
			sim.finally('the styles are in the order the answers arrived', () => {
				const landed = raced_styles().map((s) => s.getAttribute('data-ogygia-region-css'));
				const want = arrived.map((n) => `/race-${n}.css`);
				orders.add(arrived.join());
				return landed.join() === want.join() ? null : `${landed.join()}, not ${want.join()}`;
			});
			await sim.play([
				[
					'both holes come onto the page',
					() => {
						document.body.innerHTML = asked
							.map(
								(n) =>
									`<ogygia-region render="defer" when="load" endpoint="/__ogygia__?id=race2700${n}&props=W3t9XQ&exp=9999999999&sig=s"><p>${n}</p></ogygia-region>`
							)
							.join('');
					}
				]
			]);
		},
		{ runs: 60, horizon: 30_000 }
	);
	for (const s of raced_styles()) s.remove();
	document.body.innerHTML = '';
	_reset();
	expect([...orders].sort(), 'with both in flight, either answer arrives first').toEqual([
		'first,second',
		'second,first'
	]);
});

it('the region styles go before the page’s own sheets, so the page’s win', () => {
	const own = document.createElement('style');
	added.push(own);
	document.head.appendChild(own);
	const region = region_style('/c.css');
	place_sheet(region, 'style[data-ogygia-region-css="/c.css"]');
	expect(region.compareDocumentPosition(own) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('a region sheet is placed beside an alternate stylesheet of the same URL, not taken for it: an alternate sheet does not apply (#2700)', () => {
	const href = new URL('/test/browser/fixtures/code-sheet-2583.css', location.href);
	const alternate = document.createElement('link');
	alternate.rel = 'alternate stylesheet';
	alternate.title = 'another look';
	alternate.href = href.href;
	added.push(alternate);
	document.head.appendChild(alternate);
	const sheet = document.createElement('link');
	sheet.rel = 'stylesheet';
	sheet.href = href.href;
	sheet.setAttribute('data-ogygia-region-css', '');
	added.push(sheet);
	expect(place_sheet(sheet, href)).toBe(sheet);
	expect(sheet.isConnected).toBe(true);
});

it('a code sheet a navigation took out comes back as the link the next page already has, a full URL matching a relative one', async () => {
	const href = new URL('/test/browser/fixtures/code-sheet-2583.css', location.href).href;
	const brought = document.createElement('link');
	brought.rel = 'stylesheet';
	brought.href = href;
	added.push(brought);
	const module = { __og_css: ['./code-sheet-2583.css'] };
	await note_code_sheets(
		'/test/browser/fixtures/code-sheet-2583.js',
		Promise.resolve().then(() => {
			document.head.appendChild(brought);
			return module;
		})
	);
	brought.remove();
	const listed = document.createElement('link');
	listed.rel = 'stylesheet';
	listed.setAttribute('href', '/test/browser/fixtures/code-sheet-2583.css');
	added.push(listed);
	document.head.appendChild(listed);
	const region = document.createElement('ogygia-region');
	added.push(region);
	use_code_sheets(region, module);
	expect(
		[...document.head.querySelectorAll('link[rel="stylesheet"]')].filter(
			(l) => (l as HTMLLinkElement).href === href
		)
	).toEqual([listed]);
});

it('an island file whose module lists no sheets, or lists them in another shape, claims none', async () => {
	const href = new URL('/test/browser/fixtures/code-sheet-unlisted.css', location.href).href;
	for (const module of [{}, { __og_css: href }, { __og_css: [1] }, { __og_css: { href } }]) {
		const brought = document.createElement('link');
		brought.rel = 'stylesheet';
		brought.href = href;
		added.push(brought);
		await note_code_sheets(
			'/test/browser/fixtures/code-sheet-unlisted.js',
			Promise.resolve().then(() => {
				document.head.appendChild(brought);
				return module;
			})
		);
		expect(brought.hasAttribute('data-ogygia-region-css')).toBe(false);
		brought.remove();
		const region = document.createElement('ogygia-region');
		added.push(region);
		use_code_sheets(region, module);
		expect(brought.isConnected).toBe(false);
	}
});
