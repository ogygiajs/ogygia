/** The site's top links: the header's row on a desktop, and the top of the phone menu. `match` is the
 *  path the link marks as current. */
export const SITE_LINKS: readonly { text: string; href: string; match: string }[] = [
	{ text: 'docs', href: '/docs/start/overview', match: '/docs' },
	{ text: 'releases', href: '/releases', match: '/releases' },
	{ text: 'tests', href: '/tests', match: '/tests' },
	{ text: 'playground', href: '/playground/getting-started/installation', match: '/playground' }
];

/** The source repository. */
export const GITHUB = 'https://github.com/ogygiajs/ogygia';

/** The phone menu's links: the docs link leads on to the docs' own nav, the rest go where they say. */
export const MENU_LINKS: { text: string; href: string; nav?: boolean }[] = [
	...SITE_LINKS.map(({ text, href }) => ({ text, href, nav: href === SITE_LINKS[0].href })),
	{ text: 'github', href: GITHUB }
];
