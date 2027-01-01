import type { NavItem, NavTree } from './types.ts';
import { dedent } from '@ogygia/core/plugin/utils';

const FRONTMATTER_BLOCK_RE = /^﻿?---\r?\n[\s\S]*?\r?\n---\r?\n?/;
const LEADING_WS_RE = /^\s+/;
const XML_SPECIAL_G = /[&<>"']/g;
const EXCESS_BLANK_LINES_G = /\n{3,}/g;

/** Strip a leading YAML frontmatter block (and a leading BOM) so the `.md` is clean prose+script. */
export function strip_frontmatter(src: string): string {
	return src.replace(FRONTMATTER_BLOCK_RE, '').replace(LEADING_WS_RE, '');
}

function xml_escape(s: string): string {
	return s.replace(
		XML_SPECIAL_G,
		(c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!
	);
}

/** Is `href` a page of this site: root-relative (`/work`), not protocol-relative (`//host`)? */
function own_page(href: string): boolean {
	return href.startsWith('/') && !href.startsWith('//');
}

/** Every page of this site the tree names, in order, nested groups included: each leaf, and each
 *  link to one of the site's own pages. */
function own_hrefs(items: NavTree, out: string[] = []): string[] {
	for (const item of items) {
		if (item.kind === 'group') own_hrefs(item.items, out);
		else if (item.kind === 'leaf' || own_page(item.href)) out.push(item.href);
	}
	return out;
}

/** A sitemap.xml over every page of this site the tree names, once each: its leaves and its links
 *  to its own pages, nested groups included (a link elsewhere is left out). An `href` of one is
 *  root-relative, so its URL is `origin + href`. */
export function build_sitemap(tree: NavTree, origin: string): string {
	const urls = [...new Set(own_hrefs(tree))]
		.map((href) => `  <url><loc>${xml_escape(origin + href)}</loc></url>`)
		.join('\n');
	return `${dedent`
		<?xml version="1.0" encoding="UTF-8"?>
		<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
		${urls}
		</urlset>
	`}\n`;
}

function bullet(item: NavItem, origin: string, markdown = false): string | null {
	if (item.kind === 'leaf') {
		const url = markdown ? `${origin}${item.href}.md` : origin + item.href;
		return `- [${item.title}](${url})${item.summary ? `: ${item.summary}` : ''}`;
	}
	if (item.kind === 'link')
		return `- [${item.label}](${own_page(item.href) ? origin + item.href : item.href})`;
	return null;
}

function section_bullets(items: NavTree, origin: string, markdown: boolean): string[] {
	const out: string[] = [];
	for (const item of items) {
		if (item.kind === 'group') out.push(...section_bullets(item.items, origin, markdown));
		else {
			const b = bullet(item, origin, markdown);
			if (b) out.push(b);
		}
	}
	return out;
}

export type LlmsOptions = {
	title?: string;
	description?: string;
	/** Link each entry to its markdown copy (`origin + href + '.md'`, what `emit.raw()` serves
	 *  at `[...slug].md`) instead of its page. Outline links stay as they are. */
	markdown?: boolean;
};

/**
 * An `llms.txt` index (llmstxt.org shape): an H1 title, an optional blockquote description, then one
 * H2 per top-level group with a bulleted link list (a nested group's leaves join its section). Loose
 * top-level pages and links go under `## Pages`. With `markdown`, each entry links to its `.md` copy.
 */
export function build_llms(tree: NavTree, origin: string, opts: LlmsOptions = {}): string {
	const lines: string[] = [`# ${opts.title ?? 'Documentation'}`, ''];
	if (opts.description) lines.push(`> ${opts.description}`, '');

	const loose = tree.filter((n) => n.kind !== 'group');
	if (loose.length) {
		lines.push('## Pages', '');
		for (const n of loose) {
			const b = bullet(n, origin, opts.markdown);
			if (b) lines.push(b);
		}
		lines.push('');
	}

	for (const n of tree) {
		if (n.kind !== 'group') continue;
		lines.push(`## ${n.label}`, '');
		lines.push(...section_bullets(n.items, origin, opts.markdown ?? false));
		lines.push('');
	}

	return `${lines.join('\n').replace(EXCESS_BLANK_LINES_G, '\n\n').trimEnd()}\n`;
}

/** One feed item. `href` is root-relative (the emitter absolutizes); `date` is ISO `YYYY-MM-DD`. */
export type RssItem = { href: string; title: string; description?: string; date: string };

export type RssOptions = {
	/** Channel title (`Svelte blog`). */
	title: string;
	/** Channel description. */
	description?: string;
	/** The section's mount (`/blog`) — becomes the channel link. */
	base: string;
	/** Feed items, newest-first preferred (the emitter re-sorts by date DESC to be safe). */
	items: RssItem[];
};

/** Pure RSS 2.0 over a list of dated items — same contract as the other emissions: no I/O, the
 *  caller supplies the origin. */
export function build_rss(origin: string, opts: RssOptions): string {
	const items = [...opts.items].sort((a, b) => (a.date < b.date ? 1 : -1));
	const rows = items
		.map((p) => {
			const url = origin + p.href;
			return [
				`\t\t<item>`,
				`\t\t\t<title>${xml_escape(p.title)}</title>`,
				`\t\t\t<link>${xml_escape(url)}</link>`,
				`\t\t\t<guid isPermaLink="true">${xml_escape(url)}</guid>`,
				...(p.description ? [`\t\t\t<description>${xml_escape(p.description)}</description>`] : []),
				`\t\t\t<pubDate>${new Date(`${p.date}T00:00:00Z`).toUTCString()}</pubDate>`,
				`\t\t</item>`
			].join('\n');
		})
		.join('\n');
	return [
		`<?xml version="1.0" encoding="UTF-8"?>`,
		`<rss version="2.0">`,
		`\t<channel>`,
		`\t\t<title>${xml_escape(opts.title)}</title>`,
		`\t\t<link>${xml_escape(origin + opts.base)}</link>`,
		...(opts.description ? [`\t\t<description>${xml_escape(opts.description)}</description>`] : []),
		rows,
		`\t</channel>`,
		`</rss>`
	].join('\n');
}
