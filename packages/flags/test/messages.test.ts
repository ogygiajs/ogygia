// `flags_name_invalid` names the rule the value broke: declared names and namespaces are lowercase,
// assignment names and variants take the og-a entry charset, and the `header` option is an HTTP
// field name.
import { expect, test } from 'vitest';
import { defineFlags } from '../src/index.ts';
import { FLAGS_ERRORS } from '../src/messages.ts';

function thrown(fn: () => unknown): string {
	try {
		fn();
	} catch (e) {
		return String((e as Error).message);
	}
	throw new Error('it did not throw');
}

test('a declared name outside its charset is told the lowercase charset', () => {
	const flags = defineFlags({ id: 'names', adapters: [] });
	const text = thrown(() => flags.flag('Hero'));
	expect(text).toMatch(/flags_name_invalid/);
	expect(text).toContain('[a-z0-9@._/-]');
	expect(text).not.toContain('A-Z');
});

test('a variant outside its charset is told the variant charset', () => {
	const flags = defineFlags({ id: 'variants', adapters: [] });
	const text = thrown(() => flags.flag('hero', { 'not ok': 50, bold: 50 }));
	expect(text).toContain('[A-Za-z0-9_.:@/-]');
});

test('a header option outside the token charset is told it is an HTTP field name', () => {
	const text = thrown(() => defineFlags({ id: 'hdr', adapters: [], header: 'og variants' }));
	expect(text).toMatch(/HTTP field name/);
});

test("flags_name_invalid's page covers the header option, not only members", () => {
	expect(FLAGS_ERRORS.flags_name_invalid.details()).toMatch(/`header`/);
});
