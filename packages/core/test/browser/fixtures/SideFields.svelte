<script lang="ts">
	const side = typeof window === 'undefined' ? 'server' : 'client';
</script>

<input id="said" value={side} />
<input id="kept" value={side} />
<input id="ticked" type="checkbox" checked={side === 'client'} />
<select id="chosen" value={side}>
	<option value="server">server</option>
	<option value="client">client</option>
</select>
<select id="grouped" value={side}>
	<optgroup label="sides">
		<option value="server">server</option>
		<option value="client">client</option>
	</optgroup>
</select>
