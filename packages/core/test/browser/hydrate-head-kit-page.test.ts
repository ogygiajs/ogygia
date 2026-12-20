// On a page Kit hydrates, an island's hydrate never takes the head's `<svelte:head>` open markers
// away. Its own file: the markers are taken once per document, so this hydrate must be the
// document's first. A page Kit does not hydrate: hydrate-head-once.test.ts.
import { expect, test } from 'vitest';
import { runtime_session } from '../../src/runtime/session.ts';
import { hydrate_island } from '../../src/runtime/hydrate-core.ts';
import { answer, counter, head_comments, hydrate_head_page } from './_hydrate-head.ts';

hydrate_head_page();

test('on a page Kit hydrates, an island of ours leaves the head’s markers to Kit', () => {
	runtime_session.kit_page = true;
	expect(hydrate_island(answer(), '/counter', counter, null, false)).not.toBeNull();
	expect(head_comments()).toEqual(['svelte-1abc23', '']);
});
