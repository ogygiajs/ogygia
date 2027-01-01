<script lang="ts">
	import EmptyUntilMounted from '$lib/EmptyUntilMounted.svelte' with { wake: 'interaction' };
</script>

<h1>Empty regions in a flex row and a grid</h1>
<div data-flex data-sim-empty style="display: flex; gap: 24px; align-items: baseline">
	<span data-a>a</span><EmptyUntilMounted /><span data-b>b</span>
</div>
<div
	data-grid
	data-sim-empty
	style="display: grid; grid-template-columns: repeat(3, 80px); gap: 24px"
>
	<span data-a>a</span><EmptyUntilMounted /><span data-b>b</span><span data-c>c</span>
</div>
