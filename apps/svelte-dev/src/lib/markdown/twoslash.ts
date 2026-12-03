/**
 * Twoslash on every script fence, as svelte.dev runs it: a `MetaParser` that marks each `js`, `ts`
 * and `svelte` fence `twoslash`, so the highlighter type-checks it, shows its hovers, and reads its
 * `// @errors` / `// @filename` / `// ---cut---` directives. A type error the fence does not name
 * with `// @errors` fails the build, as it does on svelte.dev.
 */
import type { Fence, MetaParser } from '@ogygia/content/markdown';

const SCRIPT_LANGS: ReadonlySet<string> = new Set(['js', 'ts', 'svelte']);
const TWOSLASH_RE = /(?:^|\s)twoslash(?:\s|$)/;

export function twoslash(): MetaParser {
	return (fence: Fence): Fence =>
		SCRIPT_LANGS.has(fence.lang) && !TWOSLASH_RE.test(fence.raw_meta)
			? { ...fence, raw_meta: `${fence.raw_meta} twoslash`.trim() }
			: fence;
}
