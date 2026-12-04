<script lang="ts">
	// A hole whose own tree reads the layout's key, and calls a method of a live value its page
	// handed it (the page-facts count lab).
	import type { PageNote } from './page-note.ts';
	import { page } from '$app/state';
	let { note }: { note: PageNote } = $props();
</script>

<p data-pfc="locale">{(page.data.locale as string | undefined) ?? 'no page data'}</p>
<p data-pfc="heavy">{note.heavy()}</p>
