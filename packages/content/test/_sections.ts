import fs from 'node:fs';
import path from 'node:path';
import type { PageSection } from '../src/markdown/sections.ts';

const IMPORTED_RE = /export const __ogygia_sections = \(\) => import\(("[^"]+")\)/;
const INLINE_RE = /export const __ogygia_sections = \(\) => Promise\.resolve\((\[.*?\])\);\n/s;

export function sections_of(code: string, filename: string): PageSection[] {
	const spec = IMPORTED_RE.exec(code)?.[1];
	if (spec === undefined) return JSON.parse(INLINE_RE.exec(code)![1]!) as PageSection[];
	const file = path.resolve(path.dirname(filename), JSON.parse(spec) as string);
	return JSON.parse(fs.readFileSync(file, 'utf8')) as PageSection[];
}
