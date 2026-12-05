<script lang="ts">
	import { Img } from '@ogygia/image';
	import { harbor_twinned } from '$lib/demos/images';
</script>

<main class="twins">
	<Img
		of={harbor_twinned}
		layout="fullWidth"
		alt="An island with a palm, at sea, by day or by night"
	/>
</main>

<style>
	:global(html),
	:global(body) {
		margin: 0;
		background: var(--paper);
	}
	.twins {
		padding: 2px;
	}
	.twins :global(img) {
		display: block;
	}
</style>
