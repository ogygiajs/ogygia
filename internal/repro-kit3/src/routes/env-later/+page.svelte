<script>
	// Islands that read $app/env/public and arrive after the page: inside a server island's answer,
	// and inside a region a remote call renders. The page itself renders no island that reads env.
	import { Region } from 'ogygia';
	import EnvHole from '#lib/EnvHole.svelte' with { render: 'deferred' };
	import { env_region } from '#lib/env.remote.js';
</script>

<h1 data-page="env-later">regions that arrive later</h1>
<EnvHole>
	{#snippet ogygiaFallback()}<p data-env-hole-fallback>loading…</p>{/snippet}
</EnvHole>
<Region of={env_region()} />
