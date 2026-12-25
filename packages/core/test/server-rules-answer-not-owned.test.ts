/**
 * THE SERVER'S RULES for an answer outside the answer path (`rule_answer_not_owned`): a request
 * that read a keyed vary and ended unanswered is said, one whose visitor left is not. Own file: a
 * broken rule stays broken for the module (the rules that break and mend are server-rules.test.ts).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { install_server_rules, server_rules } from '../src/server/rules.ts';
import { end_request_scope, request_scope } from '../src/plugin/request-scope.ts';
import { OwnerRegistry } from '../src/plugin/owners.ts';
import { set_vary_keyed } from '../src/plugin/reads.ts';
import { app_vary, browser_owner } from '../src/server/request-model.ts';

install_server_rules();
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
afterEach(() => vi.restoreAllMocks());

describe('server rules: answers outside the answer path', () => {
	it('a request that read a keyed vary and ended unanswered breaks the rule, unless its visitor left', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		new OwnerRegistry({
			owners: [{ prefix: 'f:', recompute: () => 'a' }],
			browser: browser_owner(),
			opted: true
		}).install();
		const leaving = new AbortController();
		const left = new Request('https://app.test/left', { signal: leaving.signal });
		app_vary(left, 'f:x', 'a');
		request_scope(left);
		leaving.abort();
		await tick(5);
		expect(server_rules.broken().map((b) => b.code)).not.toContain('rule_answer_not_owned');
		const unanswered = new Request('https://app.test/unanswered');
		app_vary(unanswered, 'f:x', 'a');
		end_request_scope(request_scope(unanswered));
		await tick(5);
		expect(server_rules.broken()).toContainEqual({
			code: 'rule_answer_not_owned',
			detail: '/unanswered read f:x'
		});
		set_vary_keyed(null);
	});
});
