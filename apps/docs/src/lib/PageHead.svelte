<script lang="ts">
	import { page } from '$app/state';
	import type { ImageDescriptor } from '@ogygia/image';
	import { ShareCard } from '$lib/og/share';
	import { short_summary } from '$lib/og/fit';

	/** Per-route document head. Title segments join as `A · ogygia`. */
	let {
		title = '',
		description = 'ogygia: the missing layer for SvelteKit. Pages ship as HTML, and only what you mark gets JavaScript.',
		category = '',
		home = false,
		share
	}: {
		title?: string;
		description?: string;
		/** Section label, the share card's crumb before the title (e.g. "Regions", "App"). */
		category?: string;
		/** Homepage variant: the card shows the wordmark and the tagline. */
		home?: boolean;
		/** The page's share card, made by its server load: a page Kit hydrates passes it. */
		share?: ImageDescriptor;
	} = $props();

	const full_title = $derived(
		title ? `${title} · ogygia` : 'ogygia - The missing layer for SvelteKit'
	);

	const card = $derived(
		share ??
			ShareCard(
				home
					? { home: true, title: 'ogygia', summary: 'The missing layer for SvelteKit.' }
					: {
							title: title || 'SSR islands for SvelteKit',
							summary: short_summary(description),
							...(category ? { category } : {})
						}
			)
	);
	const og_image = $derived(new URL(card.src, page.url).href);
	const canonical = $derived(new URL(page.url.pathname, 'https://ogygiajs.dev').href);
	const og_alt = $derived(
		home ? 'ogygia - The missing layer for SvelteKit' : title ? `${title} · ogygia` : 'ogygia'
	);
</script>

<svelte:head>
	<title>{full_title}</title>
	<meta name="description" content={description} />
	<link rel="canonical" href={canonical} />
	<meta name="theme-color" content="#0d110f" media="(prefers-color-scheme: dark)" />
	<meta name="theme-color" content="#f3f4ef" media="(prefers-color-scheme: light)" />
	<meta name="color-scheme" content="dark light" />

	<meta property="og:type" content="website" />
	<meta property="og:site_name" content="ogygia" />
	<meta property="og:title" content={full_title} />
	<meta property="og:description" content={description} />
	<meta property="og:locale" content="en_US" />
	<meta property="og:image" content={og_image} />
	<meta property="og:image:width" content="1200" />
	<meta property="og:image:height" content="630" />
	<meta property="og:image:type" content="image/png" />
	<meta property="og:image:alt" content={og_alt} />

	<meta name="twitter:card" content="summary_large_image" />
	<meta name="twitter:title" content={full_title} />
	<meta name="twitter:description" content={description} />
	<meta name="twitter:image" content={og_image} />
</svelte:head>
