<script lang="ts">
	let { read }: { read: () => string } = $props();
</script>

<ul>
	<li class="alice">Alice <input name="qty" /></li>
	<li class="bob">Bob <input name="qty" /></li>
	<li class="carol">Carol <input name="qty" /></li>
</ul>
<input type="checkbox" name="c" class="ca" />
<input type="checkbox" name="c" class="cb" />
<textarea name="t" class="t1">one</textarea>
<textarea name="t" class="t2">two</textarea>
<select multiple><option class="oa">a</option><option class="ob">b</option></select>
<input type="file" class="f1" />
<input type="file" class="f2" />
<p>{read()}</p>
