/**
 * Reading the JSON files flags keeps beside an app: the committed catalog snapshot and the
 * inventory the plugin writes. A file that cannot be read or parsed is `flags_catalog_unreadable`,
 * naming it.
 *
 * @internal
 *
 * @packageDocumentation
 */
import fs from 'node:fs';
import { OgygiaError } from './messages.ts';

/** The JSON in `file`, or `undefined` when there is no such file. */
export function read_json_file(file: string, which: 'catalog' | 'inventory'): unknown {
	if (!fs.existsSync(file)) return undefined;
	try {
		return JSON.parse(fs.readFileSync(file, 'utf8'));
	} catch (e) {
		throw new OgygiaError('flags_catalog_unreadable', {
			file,
			which,
			reason: e instanceof Error ? e.message : String(e)
		});
	}
}
