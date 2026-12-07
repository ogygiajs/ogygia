import type { Locator } from '@playwright/test';

/** What a region draws: its first descendant with a box. A region is `display: contents`, so it has
 *  no box of its own for Playwright to scroll to or hover; a visitor scrolls to and hovers what it
 *  draws, and the region hears both. */
export const drawn = (region: Locator): Locator =>
	region.locator('*').filter({ visible: true }).first();
