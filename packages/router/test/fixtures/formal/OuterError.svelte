<script>
	let { status, error, data } = $props();
</script>

<p data-error="outer">{status}|{error.message}|{JSON.stringify(data)}</p>
