<script lang="ts">
	import '$lib/styles/widget.css';
	import ImgPick from '$lib/demos/ImgPick.svelte' with { wake: 'load' };
	import { harbor } from '$lib/demos/images';
</script>

<main class="layouts">
	<ImgPick of={harbor} layout="constrained" width={480} alt="An island with a palm, at sea" />
	<ImgPick of={harbor} layout="fullWidth" alt="The same island, as wide as the frame" />
	<ImgPick of={harbor} layout="fixed" width={160} height={90} alt="The same island, small" />
</main>

<style>
	:global(html),
	:global(body) {
		margin: 0;
		background: var(--paper);
	}
	.layouts {
		display: grid;
		gap: 1.25rem;
		padding: 2px;
	}
</style>
