import { beforeAll, expect, test, vi } from 'vitest';
import { stringify } from 'devalue';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { load_devalue } from '../../src/runtime/devalue-lane.ts';
import { region_fragment } from './_html.ts';
import { seed_page_once } from '../../src/runtime/seeds.ts';
import { page_state } from '../../src/shims/page-store.svelte.ts';

beforeAll(async () => {
	init(link_boot());
	await load_devalue();
	seed_page_once();
});

test('facts that do not parse are skipped, the readable ones still join, and dev says why', async () => {
	const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
	try {
		region_fragment(
			'<script type="application/ogygia-page-facts">{not devalue\x3C/script><p>mangled</p>'
		);
		region_fragment(
			`<script type="application/ogygia-page-facts">${stringify({ who: 'readable' })}\x3C/script><p>hole</p>`
		);
		seed_page_once();
		expect((page_state.data as { who?: string }).who).toBe('readable');
		expect(said.mock.calls.map((c) => c.map(String).join(' ')).join('\n')).toContain(
			'page_payload_unreadable'
		);
	} finally {
		said.mockRestore();
	}
});
