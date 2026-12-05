<script lang="ts">
	let { read }: { read: () => string } = $props();
</script>

<label>File <input type="file" name="f" /></label>
<label>Agree <input type="checkbox" name="a" /></label>
<p>{read()}</p>
