<script>
	import DynamicPublicEnvRead from '$lib/DynamicPublicEnvRead.svelte' with { wake: 'load' };
</script>

<h1 data-page="env-load">A region reads Kit's dynamic public env at load</h1>
<DynamicPublicEnvRead where="load" />
