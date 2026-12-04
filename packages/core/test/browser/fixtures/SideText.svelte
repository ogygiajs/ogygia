<script lang="ts">
	let side = $state(typeof window === 'undefined' ? 'server' : 'client');
</script>

<p id="changed" data-side={side}>{side}</p>
