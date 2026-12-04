/** What one page view of the page-facts count lab cost the server (e2e/page-facts-count.spec.ts):
 *  page-facts lookups answered, and runs of the page's own `load`, per slug. */
export type Counts = { lookups: number; page_loads: number };

const BY_SLUG: Map<string, Counts> = new Map();
const LAB_ROUTES: ReadonlySet<string> = new Set([
	'/page-facts-count/[slug]',
	'/page-facts-count/[slug]/answer',
	'/page-facts-count/[slug]/both',
	'/page-facts-count/[slug]/snippet'
]);

/** The counts of `slug`, made on first use. */
export function counts_of(slug: string): Counts {
	let c = BY_SLUG.get(slug);
	if (!c) BY_SLUG.set(slug, (c = { lookups: 0, page_loads: 0 }));
	return c;
}

/** The slug a page-facts lookup of the lab asks about, or null for any other request. */
export function looked_up_slug(event: {
	isDataRequest: boolean;
	route: { id: string | null };
	params: Partial<Record<string, string>>;
	request: Request;
}): string | null {
	if (!event.isDataRequest || !LAB_ROUTES.has(event.route.id ?? '')) return null;
	if (!event.request.headers.has('x-ogygia-page-facts')) return null;
	return event.params.slug ?? null;
}
