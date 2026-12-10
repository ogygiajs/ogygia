import fs from 'node:fs';

export function file_stamps(files: readonly string[]): number[] {
	return files.map((f) => {
		try {
			return fs.statSync(f).mtimeMs;
			// oxlint-disable-next-line ogygia/no-silent-failures -- a file that is gone has no time, and an entry made from it is made again
		} catch {
			return -1;
		}
	});
}

export function files_unchanged(
	files: readonly string[] | undefined,
	stamps: readonly number[] | undefined
): boolean {
	if (!files?.length) return true;
	if (stamps === undefined || stamps.length !== files.length) return false;
	const now = file_stamps(files);
	return now.every((t, i) => t !== -1 && t === stamps[i]);
}
