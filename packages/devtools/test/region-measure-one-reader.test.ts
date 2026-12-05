// A region takes no box of its own (the server writes it `display: contents`), so a box read off the
// region element says nothing about where it lies. Devtools and the profiler place a region by the one
// reader core shares (`drawn_box`, `@ogygia/core/internal/instruments`), never by a box read of their
// own: each such read here is of an element that has a box (the dock's own UI, a fixed bar, an image).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../src', import.meta.url));
const BOX_READ = /\.(getBoundingClientRect|getClientRects)\(/g;

const ALLOWED: Readonly<Record<string, number>> = {
	'devtools/Devtools.svelte': 1,
	'devtools/bottom-chrome.ts': 1,
	'profiler/amondin-standalone.ts': 2,
	'profiler/ui/Treemap.svelte': 1,
	'profiler/ui/SiteView.svelte': 1,
	'profiler/ui/Flame.svelte': 1,
	'profiler/ui/Scrub.svelte': 1,
	'profiler/ui/Timeline.svelte': 1
};

function files(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
		e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]
	);
}

it('devtools and the profiler place a region by the shared drawn box, never by a box read of their own (#2470 review 1)', () => {
	const found: Record<string, number> = {};
	for (const f of files(SRC)) {
		if (!/\.(ts|svelte)$/.test(f)) continue;
		const n = readFileSync(f, 'utf8').match(BOX_READ)?.length ?? 0;
		if (n) found[path.relative(SRC, f).split(path.sep).join('/')] = n;
	}
	expect(found).toEqual(ALLOWED);
});
