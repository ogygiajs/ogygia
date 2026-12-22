/**
 * What the flags plugin and the runtime share: the members module's id (§4.3 item 4) and where the
 * inventory is written under the app's root.
 *
 * @internal
 */
export const MEMBERS_MODULE = 'virtual:ogygia/flags-members';
/** Where the plugin writes the inventory and `flagInventory()` reads it, under the app's root. */
export const INVENTORY_FILE = 'node_modules/.ogygia/flags-inventory.json';
