<script lang="ts">
	import ClientOnlyLines from '$lib/ClientOnlyLines.svelte' with { wake: 'visible' };
</script>

<h1>A client-only component below the fold</h1>
<div style="height: 3000px"></div>
<div data-below data-sim-empty><ClientOnlyLines /></div>
<div style="height: 1500px"></div>
<p data-end>end</p>
