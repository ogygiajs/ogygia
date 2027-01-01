/**
 * The lazy chunks' messages (src/messages/lazy.ts) where no boot linked them and nothing published
 * the runtime's: the code's line alone, its arguments in the link's query, as a production build
 * prints (#2719).
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OgygiaError, warn } from '../src/messages/lazy.ts';
import { boot_link_or_null } from '../src/runtime/lazy-link.ts';

const KEY = Symbol.for('ogygia.messages');
const scope = globalThis as unknown as Record<symbol, unknown>;
let kept: unknown;

beforeEach(() => {
	kept = scope[KEY];
	delete scope[KEY];
});
afterEach(() => {
	scope[KEY] = kept;
	vi.restoreAllMocks();
});

it('a warning with no boot and no published runtime keeps its arguments in the link', () => {
	expect(boot_link_or_null()).toBeNull();
	const printed = vi.spyOn(console, 'warn').mockImplementation(() => {});
	(warn as (code: string, a?: unknown) => void)('x', { name: 'y' });
	expect(printed).toHaveBeenCalledWith('[ogygia] https://ogygiajs.dev/e/x?name=y');
});

it('an error with no boot and no published runtime carries its code and its arguments in the link', () => {
	const e = new (OgygiaError as unknown as new (
		code: string,
		a?: unknown
	) => Error & {
		code: string;
	})('slot_not_linked', { name: 'nav' });
	expect(e.code).toBe('slot_not_linked');
	expect(e.message).toBe('[ogygia] https://ogygiajs.dev/e/slot_not_linked?name=nav');
});
