<script lang="ts">
	// A hole whose tree takes only `navigating` from $app/state: it reads nothing of its page.
	import { busy } from './busy.ts';
</script>

<p data-pfa="busy">{busy() ? 'busy' : 'idle'}</p>
