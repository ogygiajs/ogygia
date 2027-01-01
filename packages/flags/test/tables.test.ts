import { describe, expect, test } from 'vitest';
import { check, table } from '@ogygia/machine/testing';
import { ANSWER, CHANGED, OF_ANSWER, RECOMPUTE, RECORD } from '../src/tables.ts';

describe('the flags tables (§18)', () => {
	test('ANSWER, every row', () => expect(table(ANSWER)).toMatchSnapshot());
	test('RECOMPUTE, every row', () => expect(table(RECOMPUTE)).toMatchSnapshot());
	test('OF_ANSWER, every row', () => expect(table(OF_ANSWER)).toMatchSnapshot());
	test('CHANGED, every row', () => expect(table(CHANGED)).toMatchSnapshot());

	test('RECORD writes iff sticky ∧ ¬pure ∧ by records ∧ self ∧ (changed ∨ (weekStale ∧ (¬shared ∨ nearIdle)))', () => {
		const kept_out = [
			'override',
			'schedule',
			'holdout',
			'layer',
			'traffic',
			'eligibility',
			'no-identity'
		];
		expect(
			check(RECORD, {
				'the §9.1 rule': (row) => {
					if (!('plan' in row)) return true;
					const i = row.input;
					const want =
						i.sticky &&
						!i.pure &&
						!kept_out.includes(i.by) &&
						i.chain === 'self' &&
						(i.changed || (i.week_stale && (!i.answer_shared || i.near_idle)));
					return row.plan === want;
				},
				'a pure decision never records': (row) =>
					!('plan' in row) || !row.input.pure || row.plan === false
			})
		).toBeGreaterThan(0);
	});

	test('an override or a QA chain is never recomputable; a non-sticky assignment is not', () => {
		expect(
			check(RECOMPUTE, {
				qa: (row) =>
					!('plan' in row) || !(row.input.qa || row.input.by === 'override') || row.plan === false,
				assignment: (row) =>
					!('plan' in row) ||
					row.input.kind !== 'assignment' ||
					row.plan === row.input.sticky ||
					row.input.qa ||
					row.input.by === 'override'
			})
		).toBeGreaterThan(0);
	});
});
