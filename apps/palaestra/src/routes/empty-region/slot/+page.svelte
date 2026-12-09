<script lang="ts">
	import EmptyUntilMounted from '$lib/EmptyUntilMounted.svelte' with { wake: 'visible' };
</script>

<h1>Empty regions that wake at once, in a flex row and a grid</h1>
<div data-flex style="display: flex; gap: 24px">
	<span data-a>a</span><EmptyUntilMounted /><span data-b>b</span>
</div>
<div data-grid style="display: grid; grid-template-columns: repeat(3, 80px); gap: 24px">
	<span data-a>a</span><EmptyUntilMounted /><span data-b>b</span>
</div>
