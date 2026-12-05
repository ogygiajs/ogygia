<script lang="ts">
	import HoleBody from '$lib/slot-markup/HoleBody.svelte' with { render: 'deferred' };
</script>

<HoleBody>{#snippet ogygiaFallback()}<p data-hole-fallback>loading</p>{/snippet}</HoleBody>
