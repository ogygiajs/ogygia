/**
 * Scope's cleanups that give cleanups (the JSDoc of src/scope.ts): "on a closed scope it runs at
 * once", also while a child of that scope is still closing, and a cleanup given to a scope whose
 * close has taken its cleanups runs once, at once. Cleanups that throw are scope.anumana.ts.
 */
import { defineModel, defineSpec, skip } from 'anumana';
import {
	ALWAYS,
	close_scope,
	give_scope,
	INITIAL,
	make_tree,
	OUTSIDE,
	Tree,
	type S
} from './scope-parts.ts';

/** The scopes (scope-parts.ts `Name`): anumana lists an argument's values from a type of this file. */
type Name = 'top' | 'mid' | 'side' | 'leaf';

const spec = defineSpec({
	of: Tree,
	state: INITIAL,
	actions: {
		/** "Closes it: its children, then its signal, then its cleanups (newest first). Safe to
		 *  call twice. Throws what the cleanups threw (an AggregateError for more than one), once
		 *  all have run." */
		close: (s: S, on: Name) => close_scope(s, on),
		closed: (s: S, on: Name) => s.closed[on],
		/** "Runs `cleanup` once, when the scope closes; cleanups run newest first. On a closed
		 *  scope it runs at once." */
		defer: (s: S, on: Name) => give_scope(s, on, { does: 'nothing' }),
		/** "A cleanup that throws does not stop the others." */
		defer_close: (s: S, on: 'leaf', target: 'top') => give_scope(s, on, { does: 'close', target }),
		defer_give: (s: S, on: 'leaf', target: 'mid') => give_scope(s, on, { does: 'give', target }),
		defer_throw: skip('scope.anumana.ts')
	},
	outside: OUTSIDE,
	always: ALWAYS
});

export default defineModel({
	spec,
	create: make_tree,
	limits: { steps: 7, each: { defer: 1, defer_give: 1, defer_close: 1, close: 2 } }
});
