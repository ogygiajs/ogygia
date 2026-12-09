/**
 * OGYGIA'S INLINE HEAD TAGS UNDER A CONTENT SECURITY POLICY: the early start's scripts
 * (../early-holes.ts, ../early-code.ts), the Kit gate's script (./kit-gate.ts) and the empty-region
 * style (../empty-region-style.ts). Each one's bytes are fixed per page, so each is a hash source of
 * a kind, script or style. A policy that would block one gets its hash added to the directive that
 * rules that kind of element: `script-src-elem` (or `style-src-elem`), else `script-src` (or
 * `style-src`), else `default-src`. Nothing else in the policy changes:
 *
 *   - no such directive: that kind is not restricted, nothing to add;
 *   - `'none'`: nothing of that kind applies, ours neither;
 *   - `'unsafe-inline'` with no nonce or hash: inline tags of that kind apply already, and adding a
 *     hash would switch `'unsafe-inline'` off for every other one;
 *   - a nonce or `'strict-dynamic'` policy: a hash is a valid source beside both.
 *
 * Server-only (node:crypto).
 */
import { createHash } from 'node:crypto';
import { EARLY_HOLES_TAG } from '../early-holes-head.ts';
import { EARLY_CODE_TAG } from '../early-code.ts';
import { EMPTY_REGION_CSS } from '../empty-region-style.ts';
import { next_tag, text_of, value_at } from '../wire-markup.ts';

/** One inline tag's hash source (`'sha256-…'`, as a policy lists it) and the kind of tag it is. */
export interface CspSource {
	readonly kind: 'script' | 'style';
	readonly hash: string;
}

/** The text between a tag's `<script…>` and `</script>`: what a CSP hash covers. */
export function script_text(tag: string): string {
	const script = next_tag(tag, 'script', 0);
	return (script && text_of(tag, script, 'script')) ?? '';
}

/** The hash source of an inline tag of `kind` whose text is `text`. */
export function inline_source(text: string, kind: CspSource['kind'] = 'script'): CspSource {
	return { kind, hash: `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'` };
}

/** The script's hash source, as a policy lists it: of the exact text the head carries, once. */
export const EARLY_HOLES_SOURCE: CspSource = inline_source(script_text(EARLY_HOLES_TAG));

/** The early start of the load wake's code (../early-code.ts): its script's hash source, once. */
export const EARLY_CODE_SOURCE: CspSource = inline_source(script_text(EARLY_CODE_TAG));

/** The empty-region style (../empty-region-style.ts): its hash source, once. */
export const EMPTY_REGION_SOURCE: CspSource = inline_source(EMPTY_REGION_CSS, 'style');

/** The directives that rule an inline tag of each kind, the most specific first. */
const DIRECTIVES: Readonly<Record<CspSource['kind'], readonly string[]>> = {
	script: ['script-src-elem', 'script-src', 'default-src'],
	style: ['style-src-elem', 'style-src', 'default-src']
};
const NONCE_OR_HASH_RE = /^'(?:nonce|sha256|sha384|sha512)-/i;
const WHITESPACE_RE = /\s+/;

/** One serialized policy (`directive sources; …`) with each hash of `kind` where its tag needs it. */
function with_hash(policy: string, kind: CspSource['kind'], add: readonly string[]): string {
	const parts = policy.split(';');
	const names = parts.map((p) => p.trim().split(WHITESPACE_RE)[0]?.toLowerCase() ?? '');
	for (const directive of DIRECTIVES[kind]) {
		const at = names.indexOf(directive);
		if (at === -1) continue;
		const sources = parts[at]!.trim().split(WHITESPACE_RE).slice(1);
		const lower = sources.map((s) => s.toLowerCase());
		const missing = add.filter((s) => !sources.includes(s));
		if (missing.length === 0) return policy;
		if (lower.length === 1 && lower[0] === "'none'") return policy;
		if (lower.includes("'unsafe-inline'") && !sources.some((s) => NONCE_OR_HASH_RE.test(s)))
			return policy;
		parts[at] = `${parts[at]!.replace(/\s*$/, '')} ${missing.join(' ')}`;
		return parts.join(';');
	}
	return policy;
}

/** One serialized policy with every source added where its kind of tag would be blocked. */
function with_sources(policy: string, sources: readonly CspSource[]): string {
	const scripts = sources.filter((s) => s.kind === 'script').map((s) => s.hash);
	const styles = sources.filter((s) => s.kind === 'style').map((s) => s.hash);
	const out = scripts.length ? with_hash(policy, 'script', scripts) : policy;
	return styles.length ? with_hash(out, 'style', styles) : out;
}

/**
 * A `Content-Security-Policy` (or `-Report-Only`) header value with each of `sources` where its tag
 * would be blocked. A header can carry several policies, comma-separated: each is checked.
 */
export function with_inline_csp(
	header: string,
	sources: readonly CspSource[] = [EARLY_HOLES_SOURCE]
): string {
	if (!header || sources.length === 0) return header;
	return header
		.split(',')
		.map((p) => with_sources(p, sources))
		.join(',');
}

const HTTP_EQUIV_RE = /http-equiv/i;

/** A head's `<meta http-equiv="content-security-policy">` policies, each with the hash where its
 *  script would be blocked. A head with none comes back as itself. A rewritten value is written
 *  double-quoted: the hash source's own quotes would end a single-quoted or unquoted one. */
export function with_inline_meta_csp(
	head: string,
	sources: readonly CspSource[] = [EARLY_HOLES_SOURCE]
): string {
	// (most heads carry no http-equiv at all: one search answers them)
	if (sources.length === 0 || !HTTP_EQUIV_RE.test(head)) return head;
	const out: string[] = [];
	let kept = 0;
	for (let t = next_tag(head, 'meta', 0); t !== null; t = next_tag(head, 'meta', t.next)) {
		if (t.attr('http-equiv')?.toLowerCase() !== 'content-security-policy') continue;
		const at = value_at(head, t, 'meta', 'content');
		if (at === -1) continue;
		const policy = t.attr('content')!;
		const next = with_inline_csp(policy, sources);
		if (next === policy) continue;
		const quoted = head[at - 1] === '"' || head[at - 1] === "'";
		const from = quoted ? at - 1 : at;
		out.push(head.slice(kept, from), `"${next.replaceAll('"', '&quot;')}"`);
		kept = at + policy.length + (quoted ? 1 : 0);
	}
	if (kept === 0) return head;
	out.push(head.slice(kept));
	return out.join('');
}

const CSP_HEADERS = ['content-security-policy', 'content-security-policy-report-only'] as const;

/** A response's CSP headers (enforced and report-only), each with the hash where it is needed. */
export function add_inline_csp(
	headers: Headers,
	sources: readonly CspSource[] = [EARLY_HOLES_SOURCE]
): void {
	if (sources.length === 0) return;
	for (const name of CSP_HEADERS) {
		const value = headers.get(name);
		if (!value) continue;
		const next = with_inline_csp(value, sources);
		if (next !== value) headers.set(name, next);
	}
}
