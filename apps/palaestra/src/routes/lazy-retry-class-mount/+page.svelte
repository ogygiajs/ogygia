<script lang="ts">
	import StampOnMount from '$lib/StampOnMount.svelte' with { wake: 'load' };
	import StampFromAbove from '$lib/StampFromAbove.svelte' with { wake: 'load' };
</script>

<h1 data-static-shell>A class in the page seed read only when an island mounts</h1>

<StampOnMount label="mount" />
<StampFromAbove from="none" label="other" />
