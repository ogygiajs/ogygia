<script lang="ts">
	import CartReader from '$lib/CartReader.svelte' with { wake: 'load' };
</script>

<h1 data-static-shell>An island reads a store with a method of its own</h1>
<CartReader />
