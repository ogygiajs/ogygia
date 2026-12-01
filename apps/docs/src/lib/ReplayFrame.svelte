<script lang="ts">
	// A demo page in a frame, with a reload (↻). Reloading remounts the iframe, so the page loads
	// again for real: its server islands show their fallback and fetch fresh HTML, its islands wake
	// again. The frame takes the page's height and follows this page's light or dark theme, unless
	// the reader picks one for the frame alone (`themes`). With `resize`, a slider sets the frame's
	// width, which is the framed page's viewport: media queries and `sizes` answer to it.
	import '$lib/styles/widget.css';
	import type { Attachment } from 'svelte/attachments';

	type Look = 'site' | 'light' | 'dark';

	let {
		src,
		title,
		label,
		note = '',
		height = 140,
		wide = false,
		resize = false,
		themes = false
	}: {
		src: string;
		title: string;
		label: string;
		note?: string;
		height?: number;
		wide?: boolean;
		/** A slider under the frame sets its width. */
		resize?: boolean;
		/** Light, dark and site buttons pick the framed page's theme. */
		themes?: boolean;
		/** Laid beside its section's words on a docs page (remark-pairs reads it). */
		pair?: boolean;
	} = $props();

	const MIN_WIDTH = 240;
	const LOOKS: readonly { look: Look; text: string }[] = [
		{ look: 'site', text: 'site' },
		{ look: 'light', text: 'light' },
		{ look: 'dark', text: 'dark' }
	];

	let n = $state(0);
	let loading = $state(true);
	// svelte-ignore state_referenced_locally
	let h = $state(height);
	let look = $state<Look>('site');
	let room = $state(0);
	let width = $state<number | null>(null);
	let frame_el = $state.raw<HTMLIFrameElement | null>(null);
	const shown = $derived(width === null ? room : Math.min(width, room));
	const uid = $props.id();

	function apply_theme(frame: HTMLIFrameElement | null, chosen: Look) {
		const inner = frame?.contentDocument?.documentElement;
		if (!inner) return;
		const t = chosen === 'site' ? document.documentElement.getAttribute('data-theme') : chosen;
		if (t) inner.setAttribute('data-theme', t);
		else inner.removeAttribute('data-theme');
	}

	$effect(() => apply_theme(frame_el, look));

	const measure: Attachment<HTMLElement> = (stage) => {
		const sizer = new ResizeObserver(() => {
			room = Math.floor(stage.getBoundingClientRect().width);
		});
		sizer.observe(stage);
		return () => sizer.disconnect();
	};

	const fit: Attachment<HTMLIFrameElement> = (frame) => {
		let sizer: ResizeObserver | null = null;
		const theme = new MutationObserver(() => apply_theme(frame, look));
		theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

		function loaded() {
			loading = false;
			frame_el = frame;
			apply_theme(frame, look);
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
			if (frame_el === frame) frame_el = null;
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
	{#if themes}
		<div class="replay-looks" role="group" aria-label="Theme of the demo">
			{#each LOOKS as l (l.look)}
				<button type="button" aria-pressed={look === l.look} onclick={() => (look = l.look)}>
					{l.text}
				</button>
			{/each}
		</div>
	{/if}
	<div class="replay-stage" {@attach measure}>
		{#key n}
			<iframe
				class="replay-view"
				{title}
				{src}
				style:height="{h}px"
				style:width={resize && room ? `${shown}px` : null}
				{@attach fit}
			></iframe>
		{/key}
	</div>
	{#if resize}
		<div class="replay-size">
			<label class="widget-meta" for="{uid}-width">frame width</label>
			<input
				id="{uid}-width"
				type="range"
				min={MIN_WIDTH}
				max={Math.max(room, MIN_WIDTH)}
				step="10"
				value={shown}
				oninput={(e) => (width = Number(e.currentTarget.value))}
			/>
			<output class="widget-meta" for="{uid}-width">{room ? `${shown} px` : 'full'}</output>
		</div>
	{/if}
	{#if note}<p class="widget-meta">{note}</p>{/if}
</div>

<style>
	.replay {
		margin-inline: auto;
	}
	.replay-stage {
		min-width: 0;
	}
	.replay-view {
		display: block;
		width: 100%;
		max-width: 100%;
		border: 0;
		background: var(--paper);
		color-scheme: normal;
	}
	.replay-stage:has(.replay-view[style*='width']) .replay-view {
		outline: 1px dashed var(--rule);
		outline-offset: 0;
	}
	.replay-looks {
		display: flex;
		gap: 0;
	}
	.replay-looks button {
		height: 28px;
		padding-inline: 0.7rem;
		font: 500 0.75rem/1 var(--font-mono);
	}
	.replay-looks button + button {
		border-left-width: 0;
	}
	.replay-looks button[aria-pressed='true'] {
		background: var(--g);
		border-color: var(--g);
		color: var(--on-g);
	}
	.replay-size {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}
	.replay-size input {
		flex: 1;
		min-width: 0;
		accent-color: var(--g);
	}
	.replay-size output {
		min-width: 4.5em;
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
</style>
