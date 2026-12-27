<script lang="ts">
	// A server island (`render: 'deferred'`): its HTML comes from its own request, after the page.
	// Its client leg imports no component, so it may read flags itself, with the request as the
	// explicit argument.
	import type { RequestEvent } from '@sveltejs/kit';
	import { requestEvent } from 'ogygia';
	import { flags, promo } from '$lib/server/flags';

	const { promo: on } = await flags.read(requestEvent<RequestEvent>()!, { promo });
</script>

{#if on}
	<aside data-promo="on">Free shipping this week.</aside>
{:else}
	<aside data-promo="off">No promotion today.</aside>
{/if}
