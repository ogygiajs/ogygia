import { expect, it } from 'vitest';
import { document } from '../src/document.ts';
import { region } from '../src/region.ts';
import Tiny from './_fixtures/Tiny.svelte';

const head_of = async (res: Response) => {
	const html = await res.text();
	return html.slice(html.indexOf('<head>'), html.indexOf('</head>'));
};

it("a document()'s head says it is a csr=false page, so a soft refresh merges it in place (#2277)", async () => {
	const head = await head_of(await document(region(Tiny as never, { n: 1 } as never)));
	expect(head).toContain('<meta name="ogygia-csr" content="false">');
});

it("a document()'s head carries the runtime bootstrap, for the islands inside it", async () => {
	const head = await head_of(await document(region(Tiny as never, { n: 1 } as never)));
	expect(head).toMatch(/<script[^>]*data-ogygia-runtime/);
});

it("a document()'s head keeps a router meta the page wrote, and adds no second one", async () => {
	const head = await head_of(
		await document(region(Tiny as never, { n: 1 } as never), {
			head: '<meta name="ogygia-router" content="plain">'
		})
	);
	expect(head.match(/name="ogygia-router"/g)).toHaveLength(1);
	expect(head).toContain('<meta name="ogygia-router" content="plain">');
});
