// A slot keeps its markup as the server sent it (#2526). An island placed from a fetched answer has
// a pristine copy of that answer, so its slots keep from the copy, not from a page another script
// already changed before the island connected.
import { afterEach, expect, test } from 'vitest';
import { bootDev } from '../../src/runtime/full.ts';
import { region_fragment } from './_html.ts';
import { SLOT_HTML } from '../../src/wire-markup.ts';

const kept = (el: Element | null) =>
	(el as (Element & { [SLOT_HTML]?: string }) | null)?.[SLOT_HTML];

afterEach(() => {
	document.body.innerHTML = '';
});

test('an island placed from an answer keeps its slot from the answer’s pristine copy, not from a slot a script changed before it connected (#2526)', () => {
	bootDev();
	const { frag } = region_fragment(
		'<ogygia-region entry="/test/browser/fixtures/Counter.svelte" wake="interaction"><ogygia-slot data-og-slot="og1"><p>server</p></ogygia-slot></ogygia-region>'
	);
	frag.querySelector('ogygia-slot p')!.textContent = 'changed';
	document.body.append(frag);
	const slot = document.querySelector('ogygia-slot')!;
	expect(slot.textContent).toBe('changed');
	expect(kept(slot)).toBe('<ogygia-slot data-og-slot="og1"><p>server</p></ogygia-slot>');
});
