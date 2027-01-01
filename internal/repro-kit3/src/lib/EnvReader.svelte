<script>
	// Shows the dynamic public env var as the BROWSER's module read it (the server renders it empty),
	// so a check sees what the island's own $app/env/public evaluated to, never the server's HTML.
	import { PUBLIC_REGION_NAME } from '$app/env/public';
	let { where } = $props();
	let shown = $state('');
	$effect(() => {
		shown = `read: ${PUBLIC_REGION_NAME}`;
	});
</script>

<p data-env-reader={where}>{shown}</p>
