<script lang="ts">
	import EmptyUntilMounted from '$lib/EmptyUntilMounted.svelte' with { wake: 'visible' };
</script>

<h1>An empty region last on the page</h1>
<div style="height: 3000px"></div>
<div data-below data-sim-empty><EmptyUntilMounted /></div>
