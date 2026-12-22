/** The members module under the package's own tests: no app, so no declaring module. Registered
 *  where `flags()` registers an app's (`MEMBERS_KEY`), before every test file. */
import { MEMBERS_KEY } from '../src/members-id.ts';

export const modules: Readonly<Record<string, () => Promise<unknown>>> = {};

(globalThis as Record<symbol, unknown>)[Symbol.for(MEMBERS_KEY)] = async () => ({ modules });
