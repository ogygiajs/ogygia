/**
 * THE SERVER'S RULES for region answers, broken: an answer without its headers and a capability
 * with a host are said with their codes. Own file: a broken rule stays broken for the module
 * (the answers that break nothing are server-rules-region.test.ts).
 */
import { describe, expect, it, vi } from 'vitest';
import {
	install_server_rules,
	note_minted_capability,
	note_region_answer,
	server_rules
} from '../src/server/rules.ts';

install_server_rules();
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const answer = (headers: Record<string, string>) => new Response(null, { status: 200, headers });

describe('server rules: region answers and minted capabilities', () => {
	it('an answer without its headers, and a capability with a host, are said with their codes', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		note_region_answer('/__ogygia__', answer({ 'cache-control': 'public, max-age=60' }));
		note_minted_capability('https://cdn.example/__ogygia__?id=abc&sig=secret');
		note_minted_capability('//cdn.example/__ogygia__?id=abc');
		await tick();
		const broken = server_rules.broken();
		expect(broken.map((b) => b.code)).toEqual([
			'rule_region_answer_shared',
			'rule_capability_not_path'
		]);
		// (the address only: never the capability's query)
		expect(broken[1]!.detail).not.toContain('sig=');
		const said = warn.mock.calls.map((c) => String(c[0])).join('\n');
		expect(said).toContain('rule_region_answer_shared');
		expect(said).toContain('rule_capability_not_path');
		warn.mockRestore();
	});
});
