// A message code names one message: the page at ogygiajs.dev/e/<code> is built from one table's
// entry, and the docs build refuses a code two tables hold. Core's own tables are checked here, so
// a clash fails core's tests, not only the docs build.
import { expect, it } from 'vitest';
import { ERRORS, WARNINGS } from '../src/messages/core.ts';
import { SERVER_ERRORS, SERVER_WARNINGS } from '../src/messages/server.ts';

const TABLES: Record<string, Record<string, unknown>> = {
	ERRORS,
	WARNINGS,
	SERVER_ERRORS,
	SERVER_WARNINGS
};

it("each of core's message codes is in one table only, so its page says one thing", () => {
	const seen = new Map<string, string>();
	const twice: string[] = [];
	for (const [table, entries] of Object.entries(TABLES))
		for (const code of Object.keys(entries)) {
			const first = seen.get(code);
			if (first !== undefined) twice.push(`${code} (${first}, ${table})`);
			else seen.set(code, table);
		}
	expect(twice).toEqual([]);
});
