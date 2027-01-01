<script>
	// A page whose island wakes at load and reads $app/env/public: reached from /plain, whose link
	// preloads it on hover.
	import EnvReader from '#lib/EnvReader.svelte' with { wake: 'load' };
</script>

<h1 data-page="env-load">an island that reads env at load</h1>
<EnvReader where="load" />
