import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, test } from 'vitest';
import { CORE_MACROS } from '../src/vite/plugin-api.ts';

const AMBIENT = fileURLToPath(new URL('../../core/ambient.d.ts', import.meta.url));

function import_meta_og_members(): string[] {
	const source = ts.createSourceFile(
		AMBIENT,
		readFileSync(AMBIENT, 'utf8'),
		ts.ScriptTarget.Latest,
		true
	);
	const names: string[] = [];
	for (const statement of source.statements) {
		if (!ts.isInterfaceDeclaration(statement) || statement.name.text !== 'ImportMetaOg') continue;
		for (const member of statement.members) {
			if (member.name && (ts.isIdentifier(member.name) || ts.isStringLiteral(member.name))) {
				names.push(member.name.text);
			}
		}
	}
	return names;
}

test('every core import.meta.og macro the build accepts is typed in ImportMetaOg, and no other', () => {
	expect(import_meta_og_members().toSorted()).toEqual([...CORE_MACROS].toSorted());
});
