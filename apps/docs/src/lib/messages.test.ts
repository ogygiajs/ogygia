import { test } from 'node:test';
import assert from 'node:assert/strict';
import { message_list } from './messages.ts';

test("the /e pages list the machine package's codes beside every other table's", () => {
	const codes = message_list().map((m) => m.code);
	assert.ok(codes.some((code) => code.startsWith('machine_')));
});
