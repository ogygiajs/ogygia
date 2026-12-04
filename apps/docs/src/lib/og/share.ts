import { short_summary } from './fit';

/** The site's share card: one PNG per page, drawn from OgCard.svelte with its props. */
export const ShareCard = import.meta.og.image.card<{
	title?: string;
	category?: string;
	summary?: string;
	home?: boolean;
}>('./OgCard.svelte', {
	width: 1200,
	height: 630,
	fonts: [
		'../fonts/instrument-sans-card-condensed-650.woff',
		'../fonts/instrument-sans-card-400.woff',
		'@fontsource/jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff'
	]
});

/** A docs page's card, from what its head says: the same props name the same PNG, so a page that
 *  shows its own card shows the one its `og:image` names. */
export function page_card(page: { title: string; category?: string; description: string }) {
	return ShareCard({
		title: page.title,
		summary: short_summary(page.description),
		...(page.category ? { category: page.category } : {})
	});
}
