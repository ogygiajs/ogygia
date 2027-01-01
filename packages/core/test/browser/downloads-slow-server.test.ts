import { expect } from 'vitest';
import { commands } from 'vitest/browser';
import { Downloads } from '@ogygia/tooling/vitest/downloads';
import { it_with_network_routes } from './_browsers.ts';

declare module 'vitest/browser' {
	interface BrowserCommands {
		hold_downloads(path: string): Promise<void>;
		keep_downloads(path: string): Promise<void>;
		held_downloads(path: string): Promise<number>;
	}
}

const HELD = 'fixtures/slow-entry.ts';
/** Longer than any fixed budget a wait for a download had: a busy runner's dev server can take this
 *  long over a module it transforms the first time (#3248). */
const SERVER_MS = 6_000;
const downloads = new Downloads();

it_with_network_routes(
	'a download the dev server answers only after six seconds is still heard as loading, as a busy runner’s server answers a module it transforms the first time (#3248)',
	async () => {
		await commands.hold_downloads(HELD);
		try {
			const loading = import(/* @vite-ignore */ `/test/browser/${HELD}?slow-server`);
			await expect.poll(() => commands.held_downloads(HELD)).toBe(1);
			const sent = setTimeout(() => void commands.keep_downloads(HELD), SERVER_MS);
			try {
				await downloads.loading('slow-entry.ts?slow-server');
				await loading;
			} finally {
				clearTimeout(sent);
			}
		} finally {
			await commands.keep_downloads(HELD);
		}
	},
	25_000
);
