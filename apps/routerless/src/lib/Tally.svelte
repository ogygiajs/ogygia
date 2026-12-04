<script lang="ts">
	import { page } from '$app/state';
	import { invalidateAll } from '$app/navigation';
	import { bump, bump_quietly } from '$lib/tally.remote';

	const tally = () => (page.data as { tally?: number }).tally;
</script>

<p data-tally>{tally()}</p>

<form {...bump} data-bump-form>
	<button data-bump>bump (remote form)</button>
</form>

<button data-bump-quietly onclick={() => bump_quietly()}>bump (command)</button>
<button data-invalidate-all onclick={() => invalidateAll()}>refresh</button>
