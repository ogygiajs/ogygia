<!--
@component
Version / locale switcher for a `dimensions()` site: one menu per axis (Bits UI `DropdownMenu`),
whose options are one radio choice with the current one checked. Choosing one navigates to its
href with Kit's `goto`. Interactive, so import it as an island (`with { wake: 'load' }`).
-->
<script lang="ts">
	import { DropdownMenu } from 'bits-ui';
	import type { Switcher } from '../dimensions.ts';

	async function go(href: string) {
		const { goto } = await import('$app/navigation');
		goto(href);
	}

	let {
		switcher,
		for: forAxis
	}: {
		switcher: Switcher;
		/** Render only these axes (e.g. `for="version"`), so axes can live in different header slots. */
		for?: string | string[];
	} = $props();

	const wanted = $derived.by(() => {
		if (!forAxis) return null;
		return Array.isArray(forAxis) ? forAxis : [forAxis];
	});
	const axes = $derived(wanted ? switcher.filter((a) => wanted.includes(a.axis)) : switcher);
</script>

{#if axes?.length}
	<div class="og-switcher">
		{#each axes as ax (ax.axis)}
			<DropdownMenu.Root>
				<DropdownMenu.Trigger class="og-sw-trigger" title={ax.label}>
					<span class="og-sw-value">{ax.current}</span>
					<svg
						class="og-sw-caret"
						width="12"
						height="12"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2.6"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg
					>
				</DropdownMenu.Trigger>
				<DropdownMenu.Portal>
					<DropdownMenu.Content class="og-sw-menu" sideOffset={6} align="end" aria-label={ax.label}>
						<DropdownMenu.RadioGroup value={ax.current}>
							{#each ax.options as o (o.value)}
								<DropdownMenu.RadioItem
									class="og-sw-opt{o.missing ? ' og-missing' : ''}"
									value={o.value}
									onSelect={() => go(o.href)}
									title={o.missing
										? `${o.value}: this page is not in ${o.value}; goes to its first page`
										: o.value}
								>
									{#snippet children({ checked })}
										<span class="og-sw-opt-val">{o.value}</span>
										{#if checked}
											<svg
												width="14"
												height="14"
												viewBox="0 0 24 24"
												fill="none"
												stroke="currentColor"
												stroke-width="2.6"
												stroke-linecap="round"
												stroke-linejoin="round"
												aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg
											>
										{/if}
									{/snippet}
								</DropdownMenu.RadioItem>
							{/each}
						</DropdownMenu.RadioGroup>
					</DropdownMenu.Content>
				</DropdownMenu.Portal>
			</DropdownMenu.Root>
		{/each}
	</div>
{/if}
