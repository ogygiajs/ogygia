<script lang="ts">
	import EmptyUntilMounted from '$lib/EmptyUntilMounted.svelte' with { wake: 'visible' };
</script>

<h1>An empty region below the fold</h1>
<div style="height: 3000px"></div>
<div data-below data-sim-empty><EmptyUntilMounted /></div>
<div style="height: 1500px"></div>
<p data-end>end</p>
