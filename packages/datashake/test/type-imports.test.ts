import { describe, expect, it } from 'vitest';
import { dedent } from '@ogygia/core/contract';
import {
	account_page_imports,
	page_data_keys_answer,
	type PageKeys,
	type PendingReads
} from '../src/analysis.ts';

const ID = '/app/src/lib/Card.svelte';

const component = (extra: string) => dedent`
	<script lang="ts">
		import { page } from '$app/stores';
		${extra}
	</script>
	<h1>{$page.data.title}</h1>
`;

const resolve = async (specifier: string) =>
	specifier.startsWith('$app/')
		? { id: `/kit/runtime/app/${specifier.slice(5).replace(/\.js$/, '')}/index.js` }
		: specifier.startsWith('./')
			? { id: `/app/src/lib/${specifier.slice(2)}` }
			: null;

/** The keys the build gives the component, after its imports are resolved. */
async function keys_of(extra: string): Promise<string[] | 'all'> {
	const answer = page_data_keys_answer(component(extra), ID, 'svelte');
	const side: PendingReads = {
		page_keys: new Map<string, PageKeys>([[ID, answer.keys ?? new Set<string>()]]),
		page_key_reasons: new Map(),
		page_pending: new Map(),
		page_route: new Set()
	};
	await account_page_imports(new Map([[ID, answer.imports]]), [side], resolve);
	const keys: PageKeys = side.page_keys.get(ID)!;
	return keys === 'all' ? 'all' : [...keys].sort();
}

describe('a type-only import never makes an island ship all of page.data (#2623)', () => {
	it.each([
		['no type import', '', ['title']],
		['`import type` from a path that resolves', "import type { Item } from './item';", ['title']],
		[
			'`import type` from a path that does not resolve',
			"import type { Item } from 'some-sdk/src/types/item';",
			['title']
		],
		[
			'`export type … from` a path that does not resolve',
			"export type { Item } from 'some-sdk/src/types/item';",
			['title']
		],
		[
			'`export type *` from a path that does not resolve',
			"export type * from 'some-sdk/src/types/item';",
			['title']
		],
		[
			'a value import from a path that does not resolve',
			"import { item } from 'some-sdk/src/types/item';",
			'all'
		],
		[
			'an inline `type` import, which still loads the module',
			"import { type Item } from 'some-sdk/src/types/item';",
			'all'
		]
	])('%s', async (_, extra, expected) => {
		expect(await keys_of(extra)).toEqual(expected);
	});
});
