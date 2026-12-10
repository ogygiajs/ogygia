<script>
	// A Kit page shell with a lake holding a `wake: 'load'` island that renders no element (#2635).
	import Region from '../../../src/Region.svelte';
	import MountsEmpty from './MountsEmpty.svelte';
</script>

<div data-shell>
	<Region __og={{ mode: 'lake', entry: 'lake-kit-empty' }}
		><p data-frozen>frozen</p>
		<Region
			__og={{
				mode: 'island',
				entry: '/test/browser/fixtures/MountsEmpty.svelte',
				component: MountsEmpty
			}}
			__props={{}}
		/></Region
	>
</div>
