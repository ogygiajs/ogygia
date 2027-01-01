<script>
	// A page whose only region never imports $app/env/public: its links go to /env by the router, and
	// to /env-load, which a hover preloads (Kit's `data-sveltekit-preload-data`).
	import Hello from '#lib/Hello.svelte' with { wake: 'load' };
</script>

<h1 data-page="plain">a page with no env</h1>
<Hello />
<a href="/env" data-to-env>to the env page</a>
<a href="/env-load" data-to-env-load data-sveltekit-preload-data="hover">to the env-load page</a>
