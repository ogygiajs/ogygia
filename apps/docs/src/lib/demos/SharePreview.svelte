<script lang="ts">
	import '$lib/styles/widget.css';
	import { page_card } from '$lib/og/share';

	let {
		title,
		category = '',
		description
	}: { title: string; category?: string; description: string; pair?: boolean } = $props();

	const card = $derived(page_card({ title, category, description }));
</script>

<figure class="widget widget--wide share">
	<div class="widget-head">
		<span class="widget-label">This page's share card</span>
		<a class="widget-state" href={card.src} target="_blank" rel="noreferrer">open the PNG ↗</a>
	</div>
	<img
		src={card.src}
		width={card.width}
		height={card.height}
		alt="The share card for this page: {title}, drawn on dark paper with kelp and waves"
		loading="lazy"
		decoding="async"
	/>
	<figcaption class="widget-meta">
		<code>og:image</code> · {card.width} × {card.height} PNG · drawn by the build from
		<code>OgCard.svelte</code>
	</figcaption>
</figure>

<style>
	.share {
		margin: 0;
	}
	.share img {
		display: block;
		width: 100%;
		height: auto;
		border: 1px solid var(--hair);
	}
	.share code {
		font: inherit;
		color: var(--g-ink);
		background: none;
		padding: 0;
	}
	.share a {
		text-decoration: underline;
		text-underline-offset: 0.2em;
	}
</style>
