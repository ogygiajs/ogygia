// The status a retry's HEAD read tells (runtime/status-told.ts, WebKit's retries, #2325): a server
// that does not take HEAD (405, 501) tells nothing about the file, so the read is "no status", and
// the retry falls back to its download rule, as when the read got no response.
import { expect, it } from 'vitest';
import { rootLife } from '@ogygia/machine';
import { status_told } from '../src/runtime/status-told.ts';

const URL_ = 'https://shop.test/_app/immutable/chunks/a.js?og-retry=1';
const answered = (status: number) => async () => new Response(null, { status });

it('a HEAD the server answered tells its status', async () => {
	expect(await status_told(URL_, answered(404), rootLife())).toBe(404);
	expect(await status_told(URL_, answered(200), rootLife())).toBe(200);
});

it('a server that does not take HEAD (405, 501) tells no status: the retry falls back to its download rule', async () => {
	expect(await status_told(URL_, answered(405), rootLife())).toBeNull();
	expect(await status_told(URL_, answered(501), rootLife())).toBeNull();
});

it('a HEAD that got no response (a code origin without CORS, a CSP that blocks it) tells no status', async () => {
	const refused = async (): Promise<Response> => {
		throw new TypeError('Failed to fetch');
	};
	expect(await status_told(URL_, refused, rootLife())).toBeNull();
});
