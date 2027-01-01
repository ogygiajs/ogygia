<script>
	let { status, error, data } = $props();
</script>

<p data-error="inner">{status}|{error.message}|{JSON.stringify(data)}</p>
