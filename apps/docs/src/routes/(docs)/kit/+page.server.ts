import { short_summary } from '$lib/og/fit';
import { ShareCard } from '$lib/og/share';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => ({
	share: ShareCard({
		title: 'csr = true',
		summary: short_summary(
			'A Kit-hydrated route that keeps the client build available. Islands still work as normal components.'
		)
	})
});
