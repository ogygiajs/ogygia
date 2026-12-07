<script lang="ts">
	let { read }: { read: () => string } = $props();
</script>

<label>Name <input name="q" value="server" /></label>
<textarea name="t">server text</textarea>
<details><summary>More</summary><span>more</span></details>
<label>Some <input type="checkbox" name="s" /></label>
<div class="pane" style="height: 40px; width: 40px; overflow: auto">
	<div style="height: 400px; width: 400px">tall</div>
</div>
<dialog><button>ok</button></dialog>
<svg tabindex="0" width="10" height="10"><rect width="10" height="10" /></svg>
<span class="host" tabindex="-1"></span>
<p>{read()}</p>
