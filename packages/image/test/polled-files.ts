import fs from 'node:fs';
import path from 'node:path';

/** How the kit-build-races fixture reads `faults.json` from its working folder, as source: its
 *  `FAULTS` plugin and its `SLOW_HOOKS` handle both poll it while a build runs. */
export const READ_FAULTS = "JSON.parse(fs.readFileSync('faults.json', 'utf8'))";

/** Writes `faults` to `faults.json` in the folder `app` all at once, so a poll that reads it
 *  meanwhile gets the old faults or the new ones, never part of a file. The new file is written
 *  beside `app`, where no watcher of the app sees it, then renamed over `faults.json`. */
export function write_faults(app: string, faults: object): void {
	const next = `${app}.faults.json`;
	fs.writeFileSync(next, JSON.stringify(faults));
	fs.renameSync(next, path.join(app, 'faults.json'));
}

/** The text of the build output file `at`, or null while it is not there. */
export function read_output(at: string): string | null {
	return fs.existsSync(at) ? fs.readFileSync(at, 'utf8') : null;
}
