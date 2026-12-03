<script lang="ts">
	import Greeting from '$lib/Greeting.svelte' with { render: 'deferred' };
</script>

<h1 data-static-shell>Frame lone</h1>

<Greeting salutation="Solo">
	{#snippet ogygiaFallback()}<p data-fallback>loading…</p>{/snippet}
</Greeting>
