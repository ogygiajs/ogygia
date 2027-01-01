<script>
	// Shows Kit 2's dynamic public env as the BROWSER's module read it (the server renders it empty),
	// so a check sees what the island's own $env/dynamic/public evaluated to.
	import { env } from '$env/dynamic/public';
	let { where } = $props();
	let shown = $state('');
	$effect(() => {
		shown = `read: ${env.PUBLIC_OG_REGION ?? 'unset'}`;
	});
</script>

<p data-env-read={where}>{shown}</p>
