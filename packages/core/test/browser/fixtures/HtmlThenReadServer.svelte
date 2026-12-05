<script lang="ts">
	let { read, note = '<em class="note">cms</em>' }: { read: () => string; note?: string } =
		$props();
</script>

<div data-og-html class="beside">{@html note ? '<!--@html-->' + note : ''}</div>
<div data-ogygia-keep><span>slot</span></div>
<label>Name <input name="q" value="server" /></label>
<p>{read()}</p>
