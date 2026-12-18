import { package_macros } from '../../../internal/macros/src/plugin.ts';
import { macro_packages } from './macro-packages.ts';

/** ogygia's macros over each package whose build runs them (./macro-packages.ts), as build plugins:
 *  a test, or an app of this repository, that reads such a package's source by path reads it as
 *  that package's build compiles it. */
export function package_sources_macros(): ReturnType<typeof package_macros>[] {
	return macro_packages().map((dir) => package_macros(dir));
}
