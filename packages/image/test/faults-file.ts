import fs from 'node:fs';
import path from 'node:path';

/** How the kit-build-races fixture reads `faults.json` from its working folder, as source: its
 *  `FAULTS` plugin and its `SLOW_HOOKS` handle both poll it while a build runs. */
export const READ_FAULTS = "JSON.parse(fs.readFileSync('faults.json', 'utf8'))";

/** Writes `faults` to `faults.json` in the folder `app`, which the fixture may be reading. */
export function write_faults(app: string, faults: object): void {
	fs.writeFileSync(path.join(app, 'faults.json'), JSON.stringify(faults));
}
