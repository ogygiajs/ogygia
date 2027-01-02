/**
 * A placeholder → the CSS that paints it. The placeholder is a tiny image made at build and kept in
 * the descriptor as a data URL, so rendering it is string work: no decode, no client script.
 *
 * @packageDocumentation
 */

const layer = (url: string | undefined): string => (url ? `url(${url})` : 'none');

/** The inline style that paints the placeholder `url` behind the image, or '' for none. An image
 *  whose `dark` file is a `<source media>` row carries that file's placeholder too, as
 *  `--og-ph-dark`: a style attribute holds no media query, so `<Img>`'s stylesheet makes it `--og-ph`
 *  while the system is dark. */
export function placeholder_style(url: string | undefined, dark?: { ph?: string }): string {
	if (!url && !dark?.ph) return '';
	const paint =
		dark === undefined
			? `background-image:${layer(url)}`
			: `--og-ph-dark:${layer(dark.ph)};background-image:var(--og-ph,${layer(url)})`;
	return `${paint};background-size:cover;background-repeat:no-repeat`;
}
