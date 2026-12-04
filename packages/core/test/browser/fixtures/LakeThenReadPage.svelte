<script lang="ts">
	import Region from '../../../src/Region.svelte';
	import LakeThenRead from './LakeThenRead.svelte';
</script>

<Region
	__og={{
		mode: 'island',
		entry: '/test/browser/fixtures/LakeThenRead.svelte',
		component: LakeThenRead,
		wake: 'interaction'
	}}
	__props={{}}
/>
