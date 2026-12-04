<script lang="ts">
	import '$lib/styles/widget.css';
	import { Img, type ImageDescriptor } from '@ogygia/image';

	let { of }: { of: ImageDescriptor; pair?: boolean } = $props();

	type Phase = 'shown' | 'waiting' | 'fading';
	const WAIT_MS = 1400;
	const FADE_MS = 700;

	let phase = $state<Phase>('shown');
	let timer: ReturnType<typeof setTimeout> | undefined;
	const bytes = $derived(of.ph ? Math.round(((of.ph.length - of.ph.indexOf(',') - 1) * 3) / 4) : 0);

	function replay() {
		clearTimeout(timer);
		phase = 'waiting';
		timer = setTimeout(() => {
			phase = 'fading';
			timer = setTimeout(() => (phase = 'shown'), FADE_MS);
		}, WAIT_MS);
	}

	$effect(() => () => clearTimeout(timer));
</script>

<div class="widget widget--wide blur">
	<div class="widget-head">
		<span class="widget-label">Blur placeholder</span>
		<button
			type="button"
			class="widget-reload"
			aria-label="Replay the placeholder"
			title="Replay the placeholder"
			aria-busy={phase !== 'shown'}
			onclick={replay}
		>
			{#if phase === 'waiting'}<span class="widget-spinner"></span>{:else}↻{/if}
		</button>
	</div>
	<div
		class="blur-box"
		data-phase={phase}
		style:background-image={of.ph ? `url(${of.ph})` : null}
		style:--fade="{FADE_MS}ms"
	>
		<Img {of} width={640} alt="An island with a palm, at sea" />
	</div>
	<p class="widget-meta" aria-live="polite">
		{#if phase === 'waiting'}
			placeholder only · the file is on its way
		{:else}
			placeholder {bytes} B, inline in the HTML · file {of.width} × {of.height} source
		{/if}
	</p>
</div>

<style>
	.blur-box {
		position: relative;
		background-size: cover;
		background-repeat: no-repeat;
		line-height: 0;
	}
	.blur-box :global(img) {
		display: block;
		width: 100%;
		height: auto;
		opacity: 1;
	}
	.blur-box[data-phase='waiting'] :global(img) {
		opacity: 0;
	}
	.blur-box[data-phase='fading'] :global(img) {
		transition: opacity var(--fade) ease-out;
	}
	@media (prefers-reduced-motion: reduce) {
		.blur-box[data-phase='fading'] :global(img) {
			transition: none;
		}
	}
</style>
