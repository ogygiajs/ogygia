<script lang="ts">
	/**
	 * The error page for an error the (docs) layout itself throws, such as the nav lookup for a docs
	 * address that does not exist: Kit renders the nearest error page above the failing layout,
	 * which is this one. It is the docs error page, so every 404 has its title and its look.
	 */
	import DocsError from './(docs)/+error.svelte';
</script>

<DocsError />
