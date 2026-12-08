<script lang="ts">
	import Counter from '$lib/Counter.svelte' with { wake: 'load' };
</script>

<h1>One island</h1>
<Counter name="load" start={1} />
