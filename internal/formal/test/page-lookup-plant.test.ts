import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dedent } from '../../../packages/core/src/contract/dedent.ts';
import { run_check } from '../src/checker.ts';
import { config, root_of } from '../src/run.ts';
import { MODULES, model } from './run-support.ts';

describe('PageLookup', () => {
	// #3205: the plant's branch set `look'` twice, so with a lookup waiting in line the two values
	// differed and the step could not be taken: the plant was checked only where no one waited.
	it('takes deadline_frees_place give-up while another lookup waits in line', () => {
		const m = model('PageLookup');
		const run = root_of(m, false);
		const root = dedent`
			---- MODULE PageLookupPlantReach ----
			EXTENDS ${run.name}
			NeverGivesUpBesideAWaiter ==
			    [][~(line # <<>> /\\ \\E c \\in Lookups : look[c] = "loading" /\\ look'[c] = "gave_up")]_vars
			====
		`;
		const out = run_check(
			'PageLookupPlantReach',
			{ ...MODULES, [run.name]: run.text, PageLookupPlantReach: root },
			config(m, ['deadline_frees_place'], [], ['NeverGivesUpBesideAWaiter'], 'Spec')
		);
		assert.equal(out.result.status, 'action-property', JSON.stringify(out.result.status));
	});
});
