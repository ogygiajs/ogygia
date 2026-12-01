<script module>
	(globalThis.__jumpstart_e2e_ran ??= []).push('lazy/+page.svelte');
</script>

<script>
	import { logged } from 'jumpstart-e2e-load-log';
	import { greeting } from 'jumpstart-e2e-workspace-dep';
</script>

<h1>Lazy</h1>
<p>{logged('lazy')}, {greeting}</p>
