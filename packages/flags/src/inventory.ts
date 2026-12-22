/**
 * `@ogygia/flags/inventory`: which modules read which members, from the flags plugin's analysis
 * (§4.3), as the last build or dev session wrote it.
 *
 * @packageDocumentation
 */
import fs from 'node:fs';
import path from 'node:path';
import { INVENTORY_FILE } from './members-id.ts';

/** One module that reads members: its file, its route (under `src/routes`) and the members. */
export interface InventoryEntry {
	readonly module: string;
	readonly route?: string;
	readonly members: readonly string[];
}

/** The inventory under the current working directory's app; empty before the plugin wrote one. */
export function flagInventory(): readonly InventoryEntry[] {
	const file = path.join(process.cwd(), INVENTORY_FILE);
	if (!fs.existsSync(file)) return [];
	return JSON.parse(fs.readFileSync(file, 'utf8')) as InventoryEntry[];
}
