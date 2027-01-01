/**
 * Writing a file that other processes may be reading at the same moment.
 *
 * @packageDocumentation
 */
import { randomUUID } from 'node:crypto';
import { renameSync, writeFileSync } from 'node:fs';

/** Writes `text` to `path`, which another process may read while it is written: into a file of its
 *  own beside it, then renamed over it, so a reader finds the old file or the new one, never part of
 *  one. */
export function write_whole(path: string, text: string): void {
	const own = `${path}.${process.pid}.${randomUUID()}.tmp`;
	writeFileSync(own, text);
	renameSync(own, path);
}
