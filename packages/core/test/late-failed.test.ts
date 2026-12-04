/**
 * A part of a streamed page that failed after the page went out shows the visitor only a card, so
 * the server's log is the one place its cause shows: `late_region_failed` logs the error after its
 * line, whatever was thrown (an Error, or a plain object a library rejects with).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { late_failed } from '../src/server/late-wire.ts';

describe('late_failed', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('logs a thrown Error after its line', () => {
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const cause = new Error('db down at db:5432');
		late_failed(cause);
		expect(said.mock.calls[0]).toContain(cause);
	});

	it('logs a plain object a promise rejected with, never reading it as the line’s arguments', () => {
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const cause = { reason: 'db down', code: 'ECONNREFUSED' };
		late_failed(cause);
		expect(said.mock.calls[0]).toContain(cause);
	});
});
