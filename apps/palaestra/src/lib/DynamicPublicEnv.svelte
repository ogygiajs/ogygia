<script>
	import { env } from '$env/dynamic/public';
	let n = $state(0);
</script>

<p data-env-region>{env.PUBLIC_OG_REGION ?? 'unset'}</p>
<button data-env-bump onclick={() => n++}>{n}</button>
