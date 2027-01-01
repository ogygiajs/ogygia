import { expect } from 'vitest';
import { EARLY_CODE_TAG, early_code_tags } from '../../src/early-code.ts';

declare module 'vitest/browser' {
	interface BrowserCommands {
		hold_downloads(path: string): Promise<void>;
		keep_downloads(path: string): Promise<void>;
	}
}

const EARLY = 'link[rel="modulepreload"][data-ogygia-graph-preload="early"]';
/** The engine reports the first contentful paint, which the early start waits for. */
export const PAINT: boolean =
	typeof PerformanceObserver !== 'undefined' &&
	!!PerformanceObserver.supportedEntryTypes?.includes('paint');

/** The page has painted contentful text (what the script waits for), where the engine reports it. */
export async function painted(): Promise<void> {
	const p = document.createElement('p');
	p.textContent = 'content';
	document.body.append(p);
	if (!PAINT) return;
	await expect
		// oxlint-disable-next-line ogygia/downloads-heard -- a paint entry, not a download: the 250-entry cap is the resource buffer's
		.poll(() => performance.getEntriesByName('first-contentful-paint').length, { timeout: 5_000 })
		.toBeGreaterThan(0);
}

/** The tail's early start for `files`, as the server writes it, run where it stands. */
export function run_early_start(files: string[]): void {
	const holder = document.createElement('div');
	holder.innerHTML = early_code_tags(files);
	const data = holder.querySelector('script[type="application/json"]')!;
	document.body.append(data);
	const run = document.createElement('script');
	run.textContent = EARLY_CODE_TAG.slice('<script>'.length, -'</script>'.length);
	document.body.append(run);
}

/** A while for the script to add what it would add. */
export const settle = (): Promise<unknown> => new Promise((r) => setTimeout(r, 300));
/** The early modulepreloads on the page. */
export const early_links = (): HTMLLinkElement[] => [
	...document.querySelectorAll<HTMLLinkElement>(EARLY)
];

/** Takes the early start's data block and links away: each test runs it on its own. */
export function remove_early_start(): void {
	document.getElementById('ogygia-early-code')?.remove();
	for (const l of early_links()) l.remove();
}
