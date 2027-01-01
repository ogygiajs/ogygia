import { flags, checkoutCta, maintenance, proBadge } from '$lib/server/flags';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const d = await flags.decisions(event, { checkoutCta, maintenance, proBadge });
	return {
		cta: d.checkoutCta.variant,
		ctaBy: `${d.checkoutCta.by}${d.checkoutCta.adapter ? `:${d.checkoutCta.adapter}` : ''}`,
		maintenance: d.maintenance.variant === 'on',
		pro: d.proBadge.variant === 'on'
	};
};

export const actions: Actions = {
	// a conversion, sent to Acme with the arm this visitor saw
	buy: async (event) => {
		await flags.track(event, 'purchase', { value: 42, assignments: [checkoutCta] });
		return { bought: true };
	}
};
