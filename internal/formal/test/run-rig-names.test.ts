import assert from 'node:assert/strict';
import { it } from 'node:test';
import { MODULES, check_models, model } from './run-support.ts';

it('fails a rig that names, in unseen, hidden or bug_sizes, a bug its model does not plant, so a misspelled key never reads as told', () => {
	const policy = model('Policy');
	const rig = policy.rig!;
	const out = check_models(
		[
			{
				...policy,
				unrigged: undefined,
				rig: {
					...rig,
					unseen: { ...rig.unseen, unseen_typo: 'a test: no such bug' },
					hidden: { hidden_typo: 'a test: no such bug' },
					bug_sizes: { ...rig.bug_sizes, sizes_typo: { MaxTries: '5' } }
				}
			}
		],
		MODULES
	);
	for (const [field, bug] of [
		['unseen', 'unseen_typo'],
		['hidden', 'hidden_typo'],
		['bug_sizes', 'sizes_typo']
	])
		assert.ok(
			out.failures.includes(
				`Policy: its rig's ${field} names ${bug}, which is not one of its planted bugs`
			),
			`no failure for ${field}'s ${bug}: ${out.failures.join('\n')}`
		);
	assert.deepEqual(check_models([policy], MODULES).failures, []);
});
