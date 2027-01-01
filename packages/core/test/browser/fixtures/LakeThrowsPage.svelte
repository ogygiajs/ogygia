<script lang="ts">
	import Region from '../../../src/Region.svelte';
	import LakeThrowsHost from './LakeThrowsHost.svelte';
</script>

<Region
	__og={{
		mode: 'island',
		entry: '/test/browser/fixtures/LakeThrowsHost.svelte',
		component: LakeThrowsHost,
		wake: 'interaction'
	}}
	__props={{}}
/>
