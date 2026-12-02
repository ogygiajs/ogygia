<!--
@component
The dialect's `a`: prose links are page addresses, not URLs. A bare href (`regions/held`: no
scheme, no leading `/`, `#` or `.`) resolves through the site under the shell's mount, so prose
never hardcodes the mount. On a `dimensions()` site it resolves in the version and language of the
page it sits on. An old address in the site's redirect history resolves to its page. Any
other href, an unknown address, or any href outside a `<Shell>` is left as written.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { get_reader_context, get_shell_context } from '../context.ts';
	import { bare_address, href_of, resolve_address } from '../outline.ts';

	let {
		href = '',
		children,
		...rest
	}: { href?: string; children?: Snippet } & Record<string, unknown> = $props();

	const ctx = get_shell_context();
	const reader = get_reader_context();

	async function resolve(h: string): Promise<string> {
		const at = bare_address(h);
		if (!at || !ctx?.site) return h;
		const to = await resolve_address(
			ctx.site.outline,
			at.path,
			reader?.slug ?? '',
			reader?.ctx ?? {}
		);
		return to ? href_of(ctx.base, to.slug) + (at.frag ? `#${at.frag}` : '') : h;
	}

	// svelte-ignore state_referenced_locally
	const resolved = await resolve(href);
</script>

<a {...rest} href={resolved}>{@render children?.()}</a>
