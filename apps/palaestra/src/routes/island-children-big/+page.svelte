<script lang="ts">
	// An island whose server markup is over the 512 KB the runtime keeps whole, with an island in its
	// slot (#2526).
	import CardShell from '$lib/CardShell.svelte' with { wake: 'load' };
	import Bumper from '$lib/Bumper.svelte' with { wake: 'load' };

	const filler = 'filler '.repeat(90_000);
</script>

<nav><a href="/">Home</a></nav>
<h1>An island over 512 KB with an island in its slot</h1>

<CardShell title="Big">
	<Bumper start={5} />
	<p data-child-filler>{filler}</p>
</CardShell>
