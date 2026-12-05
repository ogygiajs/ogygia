<script lang="ts">
	import type { Snippet } from 'svelte';
	import BodyHole from './BodyHole.svelte' with { render: 'deferred', fetch: 'load' };

	let { body }: { body: Snippet } = $props();
</script>

<BodyHole {body} />
