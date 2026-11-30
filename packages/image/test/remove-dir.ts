// The one way a test, an e2e file or a bench deletes a folder whose path it was given (a handoff's, the
// environment's, one that may be empty).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const FOLDERS: readonly string[] = [
	path.join('node_modules', '.ogygia', 'image', 'runs'),
	path.join('node_modules', '.cache', 'ogygia-image-e2e')
];

function inside(dir: string, parent: string): boolean {
	const rel = path.relative(parent, dir);
	return rel !== '' && rel.split(path.sep)[0] !== '..' && !path.isAbsolute(rel);
}

function real(dir: string): string {
	const parent = path.dirname(dir);
	return fs.existsSync(parent) ? path.join(fs.realpathSync(parent), path.basename(dir)) : dir;
}

/** Deletes the folder `dir` and all it holds, if it is there. Refuses, and deletes nothing, unless
 *  `dir` is an absolute path inside the system's temporary folder and outside this repository, or
 *  right under an image cache's `runs` folder or the e2e modes' temporary folders; and refuses
 *  whatever holds this repository or the working folder. */
export function remove_dir(dir: string): void {
	const at = real(dir);
	const temp = fs.existsSync(os.tmpdir()) ? fs.realpathSync(os.tmpdir()) : os.tmpdir();
	const ours = FOLDERS.some((folder) => path.dirname(at).endsWith(path.sep + folder));
	const held = [REPO, process.cwd()].map(real).some((kept) => kept === at || inside(kept, at));
	const made = ours || (inside(at, temp) && !inside(at, REPO));
	if (!path.isAbsolute(dir) || path.normalize(dir) !== dir || held || !made)
		throw new Error(`refused to delete ${JSON.stringify(dir)}: not a folder a test made`);
	fs.rmSync(at, { recursive: true, force: true });
}
