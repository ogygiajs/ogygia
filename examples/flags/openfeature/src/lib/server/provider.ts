/**
 * A local OpenFeature provider: a stand-in for the app's real one, so the example makes no network
 * call. It is an ordinary `Provider`: its flags are a table in memory, and a change emits the
 * configuration-changed event `openfeature({ changes: true })` listens to.
 */
import {
	ErrorCode,
	OpenFeatureEventEmitter,
	ProviderEvents,
	StandardResolutionReasons,
	type EvaluationContext,
	type JsonValue,
	type Provider,
	type ResolutionDetails
} from '@openfeature/server-sdk';

/** One flag: a value for everyone, or one per targeting key. */
export type LocalFlag = {
	value: boolean | string;
	variant?: string;
	/** Answers for chosen targeting keys (core's browser id, `og-vid`). */
	byKey?: Readonly<Record<string, boolean | string>>;
};

export class LocalProvider implements Provider {
	readonly metadata = { name: 'local' } as const;
	readonly runsOn = 'server';
	readonly events = new OpenFeatureEventEmitter();
	readonly #flags: Map<string, LocalFlag>;

	constructor(flags: Readonly<Record<string, LocalFlag>>) {
		this.#flags = new Map(Object.entries(flags));
	}

	/** Changes one flag, as a provider's console would, and says so. */
	set(key: string, flag: LocalFlag): void {
		this.#flags.set(key, flag);
		this.events.emit(ProviderEvents.ConfigurationChanged, { flagsChanged: [key] });
	}

	#resolve<T>(key: string, fallback: T, context: EvaluationContext, type: string) {
		const flag = this.#flags.get(key);
		if (!flag)
			return {
				value: fallback,
				reason: StandardResolutionReasons.ERROR,
				errorCode: ErrorCode.FLAG_NOT_FOUND
			};
		const keyed =
			context.targetingKey !== undefined ? flag.byKey?.[context.targetingKey] : undefined;
		const value = keyed ?? flag.value;
		if (typeof value !== type)
			return {
				value: fallback,
				reason: StandardResolutionReasons.ERROR,
				errorCode: ErrorCode.TYPE_MISMATCH
			};
		return {
			value: value as T,
			...(flag.variant !== undefined && keyed === undefined ? { variant: flag.variant } : {}),
			reason:
				keyed !== undefined
					? StandardResolutionReasons.TARGETING_MATCH
					: StandardResolutionReasons.STATIC
		};
	}

	async resolveBooleanEvaluation(
		key: string,
		fallback: boolean,
		context: EvaluationContext
	): Promise<ResolutionDetails<boolean>> {
		return this.#resolve(key, fallback, context, 'boolean');
	}

	async resolveStringEvaluation(
		key: string,
		fallback: string,
		context: EvaluationContext
	): Promise<ResolutionDetails<string>> {
		return this.#resolve(key, fallback, context, 'string');
	}

	async resolveNumberEvaluation(key: string, fallback: number): Promise<ResolutionDetails<number>> {
		return {
			value: fallback,
			reason: StandardResolutionReasons.ERROR,
			errorCode: ErrorCode.FLAG_NOT_FOUND
		};
	}

	async resolveObjectEvaluation<T extends JsonValue>(
		key: string,
		fallback: T
	): Promise<ResolutionDetails<T>> {
		return {
			value: fallback,
			reason: StandardResolutionReasons.ERROR,
			errorCode: ErrorCode.FLAG_NOT_FOUND
		};
	}
}

/** The provider the app sets. */
export const provider = new LocalProvider({
	maintenance: { value: false },
	'banner-copy': { value: 'long', variant: 'long' }
});
