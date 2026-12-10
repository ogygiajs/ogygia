// The browser's stand-ins for the server's half of a region's render (src/region-server.browser.ts):
// every reader answers "none", and the request event refuses with its message code.
import { describe, expect, it } from 'vitest';
import * as browser from '../src/region-server.browser.ts';

describe('#region-server in the browser', () => {
	it('refuses getRequestEvent with request_event_server_only', () => {
		expect(() => browser.get_request_event()).toThrow(/e\/request_event_server_only/);
	});
});
