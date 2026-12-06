<script lang="ts">
	import { getContext } from 'svelte';

	const theme = getContext<string | undefined>('theme');
</script>

<span class="island" data-theme-reader={theme ?? '(none)'}>theme={theme ?? '(none)'}</span>
