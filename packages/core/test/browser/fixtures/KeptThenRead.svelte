<script lang="ts">
	let { read }: { read: () => string } = $props();
</script>

<div data-ogygia-keep><span>slot</span></div>
<label>Name <input name="q" value="server" /></label>
<ogygia-region entry="" render="defer" when="load" endpoint="/answer"><i>wait</i></ogygia-region>
<p>{read()}</p>
