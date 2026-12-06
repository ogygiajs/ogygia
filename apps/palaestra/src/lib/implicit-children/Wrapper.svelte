<script lang="ts">
	import type { Snippet } from 'svelte';
	import Body from './Body.svelte' with { wake: 'load' };
	let { children }: { children: Snippet } = $props();
</script>

<Body body={children} />
<Body tabs={[{ content: children }]} />
