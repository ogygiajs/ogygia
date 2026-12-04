<script lang="ts">
	import { Img, type ImageDescriptor } from '@ogygia/image';
	import type { Attachment } from 'svelte/attachments';

	type Layout = 'constrained' | 'fullWidth' | 'fixed';

	let {
		of,
		layout,
		width,
		height,
		alt
	}: { of: ImageDescriptor; layout: Layout; width?: number; height?: number; alt: string } =
		$props();

	let box = $state(0);
	let picked = $state('');
	let format = $state('');
	let dpr = $state(1);

	const watch: Attachment<HTMLElement> = (figure) => {
		const img = figure.querySelector('img');
		if (!img) return;
		function read() {
			if (!img) return;
			box = Math.round(img.getBoundingClientRect().width);
			dpr = window.devicePixelRatio;
			const file = img.currentSrc.split('?')[0];
			picked = /-(\d+)x\d+(?:[./]|$)/.exec(file)?.[1] ?? '';
			format = /\.(avif|webp|png|jpe?g)$/.exec(file)?.[1] ?? '';
		}
		const sizer = new ResizeObserver(read);
		sizer.observe(img);
		img.addEventListener('load', read);
		read();
		return () => {
			sizer.disconnect();
			img.removeEventListener('load', read);
		};
	};
</script>

<figure class="pick" {@attach watch}>
	<Img {of} {layout} {width} {height} {alt} />
	<figcaption>
		<code>{layout}</code>
		<span>box {box || '…'} px</span>
		<span aria-live="polite">picked {picked ? `${picked}w ${format}` : '…'}</span>
		{#if dpr !== 1}<span>{dpr}× screen</span>{/if}
	</figcaption>
</figure>

<style>
	.pick {
		margin: 0;
		display: grid;
		gap: 0.4rem;
		min-width: 0;
	}
	.pick :global(img) {
		display: block;
	}
	figcaption {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem 0.75rem;
		font: 400 0.6875rem/1.4 var(--font-mono);
		color: var(--ink-3);
	}
	figcaption code {
		font: inherit;
		color: var(--g-ink);
		background: none;
		padding: 0;
	}
</style>
