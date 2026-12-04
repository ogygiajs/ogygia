<script lang="ts">
	// THE CODE-PROPS LAB (e2e/page-facts-count.spec.ts): a hole that reads the layout's key is handed
	// a live value whose method reads the page's. That method is code the hole's own tree does not
	// hold, so its lookup runs every load.
	import { PageNote } from '$lib/page-facts-count/page-note.ts';
	import NoteHole from '$lib/page-facts-count/NoteHole.svelte' with {
		render: 'deferred',
		fetch: 'load'
	};
</script>

<h1>page facts code props</h1>
<NoteHole note={new PageNote()} />
