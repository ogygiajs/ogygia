<script>
	let { status, error, data } = $props();
</script>

<p data-error="root">{status}|{error.message}|{JSON.stringify(data)}</p>
