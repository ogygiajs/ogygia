<script>
	// A prerendered csr=false page whose island reads a dynamic public env var: the browser must read
	// the deployed server's value, not the one the build had.
	import EnvReader from '#lib/EnvReader.svelte' with { wake: 'load' };
</script>

<h1 data-page="env-prerendered">a prerendered page</h1>
<EnvReader where="prerendered" />
