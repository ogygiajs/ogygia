import { expect, it } from 'vitest';
import { shared_headers } from '../src/entry.ts';

it('a stored page replays none of one answer’s own headers, and no og- header', () => {
	const own = [
		'age',
		'connection',
		'content-length',
		'date',
		'etag',
		'keep-alive',
		'last-modified',
		'set-cookie',
		'transfer-encoding',
		'vary',
		'x-ogygia-postrender',
		'og-key'
	];
	const headers = new Headers(own.map((h) => [h, '1']));
	headers.set('content-type', 'text/html');
	expect(shared_headers(headers)).toEqual({ 'content-type': 'text/html' });
});
