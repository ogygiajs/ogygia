<script lang="ts">
	import Frame from '../../src/site/components/Frame.svelte';
	import Link from '../../src/site/components/Link.svelte';
	import type { Site } from '../../src/site/site.ts';

	let { site }: { site: Site } = $props();
</script>

<Frame {site} sidebar={null}><Link href="guide/b">b</Link><Link href="guide/secret">s</Link></Frame>
