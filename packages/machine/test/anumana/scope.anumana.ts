/**
 * Scope (the JSDoc of src/scope.ts) on four real scopes, its cleanups doing nothing, throwing or
 * closing a scope: a close closes its children newest first, then aborts its signal, then runs its
 * cleanups newest first, and throws what they threw; a parent closed from inside its child's close
 * waits until that close is done. Cleanups that give cleanups are scope-gives.anumana.ts.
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
		defer_throw: (s: S, on: 'side' | 'mid') => give_scope(s, on, { does: 'throw' }),
		defer_give: skip('scope-gives.anumana.ts')
	},
	outside: OUTSIDE,
	always: ALWAYS
});

export default defineModel({
	spec,
	create: make_tree,
	limits: { steps: 7, each: { defer: 2, defer_throw: 2, defer_close: 1, close: 2 } }
});
