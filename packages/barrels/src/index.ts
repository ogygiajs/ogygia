import { OgygiaError } from './messages.ts';

/**
 * @deprecated `barrels()` moved: `import { barrels } from '@ogygia/barrels/vite'`. Called from here,
 * it throws `barrels_import_moved`.
 */
export function barrels(..._options: unknown[]): never {
	throw new OgygiaError('barrels_import_moved');
}
