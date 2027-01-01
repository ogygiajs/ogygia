<script lang="ts">
	import EmptyAlways from '$lib/EmptyAlways.svelte' with { wake: 'load' };
</script>

<h1>An empty region that wakes on load, in a grid</h1>
<div
	data-grid
	data-sim-empty
	style="display: grid; grid-template-columns: repeat(3, 80px); gap: 24px"
>
	<span data-a>a</span><EmptyAlways /><span data-b>b</span>
</div>
