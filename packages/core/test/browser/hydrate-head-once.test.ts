// On a page Kit does not hydrate, an island's hydrate takes the head's `<svelte:head>` open markers
// away once, at the first island. A page Kit hydrates: hydrate-head-kit-page.test.ts.
import { expect, test } from 'vitest';
import { runtime_session } from '../../src/runtime/session.ts';
import { hydrate_island } from '../../src/runtime/hydrate-core.ts';
import { answer, counter, fresh_page, head_comments, hydrate_head_page } from './_hydrate-head.ts';

hydrate_head_page();

test('on a page Kit does not hydrate, the first island takes the open markers away, and a later island leaves the head as it is: it is done once per page', () => {
	runtime_session.kit_page = false;
	expect(hydrate_island(answer(), '/counter', counter, null, false)).not.toBeNull();
	expect(head_comments()).toEqual(['']);

	fresh_page();
	expect(hydrate_island(answer(), '/counter', counter, null, false)).not.toBeNull();
	expect(head_comments()).toEqual(['svelte-1abc23', '']);
});
