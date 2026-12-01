<script lang="ts">
	// A demo page in a frame, with a reload (↻). Reloading remounts the iframe, so the page loads
	// again for real: its server islands show their fallback and fetch fresh HTML, its islands wake
	// again. The frame takes the page's height and follows this page's light or dark theme.
	import '$lib/styles/widget.css';
	import type { Attachment } from 'svelte/attachments';

	let {
		src,
		title,
		label,
		note = '',
		height = 140,
		wide = false
	}: {
		src: string;
		title: string;
		label: string;
		note?: string;
		height?: number;
		wide?: boolean;
	} = $props();

	let n = $state(0);
	let loading = $state(true);
	// svelte-ignore state_referenced_locally
	let h = $state(height);

	const fit: Attachment<HTMLIFrameElement> = (frame) => {
		let sizer: ResizeObserver | null = null;
		const theme = new MutationObserver(() => follow_theme());
		theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

		function follow_theme() {
			const inner = frame.contentDocument?.documentElement;
			if (!inner) return;
			const t = document.documentElement.getAttribute('data-theme');
			if (t) inner.setAttribute('data-theme', t);
			else inner.removeAttribute('data-theme');
		}

		function loaded() {
			loading = false;
			follow_theme();
			const doc = frame.contentDocument;
			const body = doc?.body;
			if (!doc || !body) return;
			const quiet = doc.createElement('style');
			quiet.textContent = '[data-ogygia-devtools-host]{display:none}';
			doc.head.append(quiet);
			sizer?.disconnect();
			sizer = new ResizeObserver(() => {
				h = Math.ceil(body.getBoundingClientRect().height);
			});
			sizer.observe(body);
		}

		frame.addEventListener('load', loaded);
		const doc = frame.contentDocument;
		if (doc && doc.readyState === 'complete' && doc.URL !== 'about:blank') loaded();
		return () => {
			frame.removeEventListener('load', loaded);
			theme.disconnect();
			sizer?.disconnect();
		};
	};
</script>

<div class="widget replay" class:widget--wide={!wide} class:widget--fill={wide}>
	<div class="widget-head">
		<span class="widget-label">{label}</span>
		<button
			type="button"
			class="widget-reload"
			aria-label="Load again"
			title="Load again"
			aria-busy={loading}
			onclick={() => {
				loading = true;
				n += 1;
			}}
		>
			{#if loading}<span class="widget-spinner"></span>{:else}↻{/if}
		</button>
	</div>
	{#key n}
		<iframe class="replay-view" {title} {src} style:height="{h}px" {@attach fit}></iframe>
	{/key}
	{#if note}<p class="widget-meta">{note}</p>{/if}
</div>

<style>
	.replay {
		margin-inline: auto;
	}
	.replay-view {
		display: block;
		width: 100%;
		border: 0;
		background: var(--paper);
		color-scheme: normal;
	}
</style>
