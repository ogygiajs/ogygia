<script lang="ts">
	let { data }: { data: { hero: 'control' | 'bold' } } = $props();
</script>

<h1 data-beta>The new navigation</h1>
<p>Behind the <code>new-nav</code> rollout. Your hero is <b data-beta-hero>{data.hero}</b>.</p>
