import fs from 'node:fs';
import path from 'node:path';
import type { PageSection } from '../src/markdown/sections.ts';

const IMPORTED_RE = /export const __ogygia_sections = \(\) => import\(("[^"]+")\)/;
const INLINE_RE = /export const __ogygia_sections = \(\) => Promise\.resolve\((\[.*?\])\);\n/s;

/** The search sections a compiled page module gives: the file it imports them from, or, with no
 *  build cache to keep that file in, the ones it holds. */
export function sections_of(code: string, filename: string): PageSection[] {
	const spec = IMPORTED_RE.exec(code)?.[1];
	if (spec === undefined) return JSON.parse(INLINE_RE.exec(code)![1]!) as PageSection[];
	const file = path.resolve(path.dirname(filename), JSON.parse(spec) as string);
	return JSON.parse(JSON.parse(fs.readFileSync(file, 'utf8')) as string) as PageSection[];
}
