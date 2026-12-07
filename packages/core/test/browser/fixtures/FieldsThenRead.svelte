<script lang="ts">
	let { read }: { read: () => string } = $props();
</script>

<input class="a" value="a" />
<input class="b" value="b" />
<input class="c" />
<input class="d" />
<input type="radio" name="s" value="s" />
<input type="radio" name="s" value="m" />
<select><option value="x">x</option><option value="y">y</option><option value="z">z</option></select
>
<input type="password" name="pw" />
<div class="note" contenteditable="true">server</div>
<x-probe2></x-probe2>
<p>{read()}</p>
