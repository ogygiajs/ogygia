/**
 * Writing a file that other processes may be reading at the same moment.
 *
 * @packageDocumentation
 */
import { writeFileSync } from 'node:fs';

/** Writes `text` to `path`, which another process may read while it is written. */
export function write_whole(path: string, text: string): void {
	writeFileSync(path, text);
}
