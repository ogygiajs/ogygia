<script>
	let { status, error, data } = $props();
</script>

<p data-denied>{status} {error.message}</p>
<pre data-denied-data>{JSON.stringify(data)}</pre>
