import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { due_tombstones, message_list, message_tombstones } from './messages.ts';

/** The packages' version: one for all, the changeset config's fixed group. */
const VERSION = (
	JSON.parse(
		readFileSync(new URL('../../../../packages/core/package.json', import.meta.url), 'utf8')
	) as { version: string }
).version;

test("the /e pages list the machine package's codes beside every other table's", () => {
	const codes = message_list().map((m) => m.code);
	assert.ok(codes.some((code) => code.startsWith('machine_')));
});

test('a tombstone is due once the version reaches the release it names, and not before', () => {
	const tombstones = [
		{ code: 'old_spelling', until: '0.1' },
		{ code: 'next_spelling', until: '0.20' },
		{ code: 'major_spelling', until: '1.0' }
	];
	assert.deepEqual(due_tombstones(tombstones, '0.19.4'), ['old_spelling']);
	assert.deepEqual(due_tombstones(tombstones, '0.20.0'), ['old_spelling', 'next_spelling']);
	assert.deepEqual(due_tombstones(tombstones, '1.0.0'), [
		'old_spelling',
		'next_spelling',
		'major_spelling'
	]);
});

test('every tombstone of every table names its release as major.minor', () => {
	for (const { code, until } of message_tombstones()) assert.match(until, /^\d+\.\d+$/, code);
});

test("no table keeps a tombstone due at the packages' version: it is deleted in the release it names", () => {
	assert.deepEqual(due_tombstones(message_tombstones(), VERSION), []);
});
