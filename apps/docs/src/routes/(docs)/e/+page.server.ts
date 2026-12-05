import type { PageServerLoad } from './$types';
import { message_description, message_list } from '$lib/messages';
import { short_summary } from '$lib/og/fit';
import { ShareCard } from '$lib/og/share';

export const prerender = true;

export const load: PageServerLoad = () => {
	const messages = message_list();
	for (const m of messages)
		ShareCard({
			title: m.code,
			category: 'Errors',
			summary: short_summary(message_description(m.kind))
		});
	return { messages };
};
