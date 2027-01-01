/**
 * `@ogygia/flags`: feature flags, experiments and data-driven assignments for ogygia, decided on the
 * server, noted as varies in the request's read set, recorded at the answer and counted at the view
 * (flags spec §4).
 *
 * @packageDocumentation
 */
import { FlagsInstance } from './instance.ts';
import type { Adapter, DefineFlagsOptions, Flags, TraitSchemas, TraitsOf } from './types.ts';

export * from './types.ts';
export { carried, overrides, stored } from './builtins.ts';

/** Any number per process; each is wired by its `owner` (§2.2). In dev the instance is owned by its
 *  defining module's run (`b.definers('@ogygia/flags', ['defineFlags'])`). */
export function defineFlags<const S extends TraitSchemas = {}, const I extends string = never>(
	options: DefineFlagsOptions<S, I>
): Flags<TraitsOf<S>, I> {
	const inst = new FlagsInstance(options as unknown as DefineFlagsOptions<TraitSchemas, string>);
	return inst.public_flags() as unknown as Flags<TraitsOf<S>, I>;
}

/** An adapter: a name, optional common members, and at least one capability (§6.2). */
export function defineAdapter<T extends Record<string, unknown> = Record<string, unknown>>(
	a: Adapter<T>
): Adapter<T> {
	return a;
}
