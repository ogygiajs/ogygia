/**
 * `@ogygia/flags/inventory`: which modules read which members, from the flags plugin's analysis
 * (§4.3), as the last build or dev session wrote it.
 *
 * @packageDocumentation
 */
import path from 'node:path';
import { INVENTORY_FILE } from './members-id.ts';
import { read_json_file } from './read-json.ts';

/** One module that reads members: its file, its route (under `src/routes`) and the members. */
export interface InventoryEntry {
	readonly module: string;
	readonly route?: string;
	readonly members: readonly string[];
}

/** The inventory under the current working directory's app; empty before the plugin wrote one. */
export function flagInventory(): readonly InventoryEntry[] {
	const read = read_json_file(path.join(process.cwd(), INVENTORY_FILE), 'inventory');
	return (read === undefined ? [] : read) as InventoryEntry[];
}
