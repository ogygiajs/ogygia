<script lang="ts">
	// Reads one Kit query entry while it runs, with no hydrate going on: a child an island mounted
	// after it hydrated (#853).
	import { remote_cache } from '../../src/shims/kit-remote/remote-cache.ts';
	remote_cache.live_query_map.get('clock')?.get('');
</script>

<p>reads</p>
