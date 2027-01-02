/**
 * The rewrite plugin's browser realm (named by `rewrite()`): what the page needs around the restorer.
 * A document a rewrite restored something in carries the restorer inline (`__og_restore`,
 * `__og_restore_adopt`); a page that has none yet loads this realm's copy at boot, a chunk of its
 * own (the boot carries none of it), for the region answers it fetches: an answer parsed before the
 * copy is in waits for it. This realm reports what the restorer recorded, restores each region
 * answer before anything reads it, and keeps a web component's own class tokens through Svelte's
 * hydrate.
 */
import {
	defineClient,
	pageHook,
	restoreReady,
	type ClientPlugin,
	type PageGlobals
} from '@ogygia/core/plugin/client';
import { keep_host_classes, note_host_classes } from './host-classes.ts';
import { report_restores } from './restore-report.ts';
import { saying } from './said.ts';

function load_restorer(w: PageGlobals): Promise<void> {
	return import('./restore.ts').then(
		({ restore, restore_adopt }) => {
			if (!pageHook('__og_restore'))
				w.__og_restore = restore as NonNullable<PageGlobals['__og_restore']>;
			if (!pageHook('__og_restore_adopt')) w.__og_restore_adopt = () => restore_adopt();
		},
		(error: unknown) => {
			saying.add(
				import('./messages.ts').then(
					({ OgygiaError }) => console.error(new OgygiaError('restorer_unloaded'), error),
					// oxlint-disable-next-line ogygia/console-has-code -- the messages module did not load: no code exists to print
					() => console.error(error)
				)
			);
		}
	);
}

const client: ClientPlugin = defineClient({
	boot({ kitPage }) {
		const w = window as PageGlobals;
		// (a Kit-hydrated page: ogygia's runtime does not boot there, so it never reported either)
		const report = () => {
			if (!kitPage) report_restores();
		};
		if (pageHook('__og_restore')) return report();
		w.__og_restore_ready = load_restorer(w).then(report);
	},
	hooks: {
		regionHydrate({ el }) {
			const noted = note_host_classes(el);
			return noted ? () => keep_host_classes(noted) : undefined;
		},
		answerParsed({ fragment }) {
			// (the page's restorer, read now: the report wraps it at boot)
			const run = pageHook('__og_restore');
			if (!run) {
				const ready = restoreReady();
				return (
					ready &&
					Promise.resolve(ready).then(() => {
						pageHook('__og_restore')?.(fragment);
					})
				);
			}
			run(fragment);
		},
		answerPlaced() {
			pageHook('__og_restore_adopt')?.();
		}
	}
});
export default client;
