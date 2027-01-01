// A folder's convention, as its JSDoc says: a partial one keeps the blessed pieces it leaves out, and
// its `label` names every group the folder makes (#2279).
import { describe, expect, it } from 'vitest';
import { folder } from '../src/folder.ts';

const page = { metadata: { title: 'x' } };

describe("a folder's convention", () => {
	it('a partial convention keeps numbered() for the rest, and its label names the groups', async () => {
		const src = folder(
			{
				'/c/00-data-state/00-a/+doc.svx': page,
				'/c/01-guide/00-b/+doc.svx': page
			},
			{ convention: { label: (slug) => slug.toUpperCase() } }
		);
		expect((await src.refs()).map((r) => r.id).sort()).toEqual(['data-state/a', 'guide/b']);
		const groups = await src.groups!();
		expect(groups.get('data-state')?.label).toBe('DATA-STATE');
		expect(groups.get('guide')?.label).toBe('GUIDE');
	});
});
