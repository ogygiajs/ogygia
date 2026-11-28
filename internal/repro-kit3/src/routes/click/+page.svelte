<script>
	// A prerendered page whose only region wakes on interaction: until it is clicked, nothing reads the
	// env the page asks for.
	import EnvOnClick from '#lib/EnvOnClick.svelte' with { wake: 'interaction' };
</script>

<h1 data-page="click">a prerendered page nothing reads the env on</h1>
<EnvOnClick />
<a href="/plain" data-to-plain>to the page with no env</a>
