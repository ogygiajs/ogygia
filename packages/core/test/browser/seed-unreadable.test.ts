import { expect, test, vi } from 'vitest';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { page_seed_of } from '../../src/runtime/seeds.ts';

init(link_boot());

const MARK = '0123456789abcdef01234567';

test('a page seed that does not parse reads as no seed, and dev says why', () => {
	const doc = document.implementation.createHTMLDocument('');
	const runtime = doc.createElement('script');
	runtime.setAttribute('data-ogygia-runtime', '');
	runtime.setAttribute('data-og-mark', MARK);
	runtime.type = 'application/x-runtime-stand-in';
	doc.head.append(runtime);
	const seed = doc.createElement('script');
	seed.type = 'application/ogygia-page';
	seed.setAttribute('data-og-format', 'json');
	seed.setAttribute('data-og-mark', MARK);
	seed.textContent = '{not json';
	doc.body.append(seed);
	const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
	try {
		expect(page_seed_of(doc)).toBeNull();
		expect(said.mock.calls.map((c) => c.map(String).join(' ')).join('\n')).toContain(
			'page_payload_unreadable'
		);
	} finally {
		said.mockRestore();
	}
});
