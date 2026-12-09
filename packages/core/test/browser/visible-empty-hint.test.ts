import { expect, test } from 'vitest';
import { bootDev } from '../../src/runtime/full.ts';
import { errors_during } from './_logged-errors.ts';

const below = (regions: string) =>
	`<div style="height: ${innerHeight * 4}px"></div>${regions}<div style="height: ${innerHeight}px"></div>`;
const tick = () => new Promise((r) => setTimeout(r, 50));
const hints = async (html: string) =>
	(
		await errors_during(async () => {
			document.body.innerHTML = below(html);
			bootDev();
			await tick();
		})
	).filter((line) => line.startsWith('region_visible_empty'));

test('in dev, a region that wakes when visible and rendered nothing on the server says so with a code, naming its entry (#2736)', async () => {
	const said = await hints(
		'<ogygia-region wake="visible" entry="chart" style="display:contents"></ogygia-region>'
	);
	expect(said).toHaveLength(1);
	expect(said[0]).toContain('chart');
});

test('in dev, two empty regions of one entry that wake when visible say it once (#2736)', async () => {
	const said = await hints(
		'<ogygia-region wake="visible" entry="map" style="display:contents"></ogygia-region><ogygia-region wake="visible" entry="map" style="display:contents"></ogygia-region>'
	);
	expect(said).toHaveLength(1);
});

test('in dev, a deferred region that loads when visible and holds nothing says so too (#2736)', async () => {
	const said = await hints(
		'<ogygia-region render="defer" when="visible" entry="feed" endpoint="/__ogygia__?id=feed00000001&exp=9999999999&sig=stub" style="display:contents"></ogygia-region>'
	);
	expect(said).toHaveLength(1);
	expect(said[0]).toContain('feed');
});

test('in dev, a region that wakes when visible and holds only a comment marker says so, as the empty style matches it (#2736)', async () => {
	const said = await hints(
		'<ogygia-region wake="visible" entry="gauge" style="display:contents"><!--[--><!--]--></ogygia-region>'
	);
	expect(said).toHaveLength(1);
	expect(said[0]).toContain('gauge');
});

test('in dev, a region that wakes when visible and holds only comments and whitespace says so, as the empty style boxes it (#2748)', async () => {
	const said = await hints(
		'<ogygia-region wake="visible" entry="carousel" style="display:contents"><!--[--><!--]-->\n\t<!----> </ogygia-region>'
	);
	expect(said).toHaveLength(1);
	expect(said[0]).toContain('carousel');
});

test('a region that wakes when visible holding only text says nothing, as its text shows (#2748)', async () => {
	expect(
		await hints(
			'<ogygia-region wake="visible" entry="note" style="display:contents">some text</ogygia-region>'
		)
	).toEqual([]);
});

test('a region that wakes when visible with server content says nothing (#2736)', async () => {
	expect(
		await hints(
			'<ogygia-region wake="visible" entry="card" style="display:contents"><p>card</p></ogygia-region>'
		)
	).toEqual([]);
});

test('an empty region that wakes at load says nothing (#2736)', async () => {
	expect(
		await hints(
			'<ogygia-region wake="load" entry="clock" style="display:contents"></ogygia-region>'
		)
	).toEqual([]);
});
