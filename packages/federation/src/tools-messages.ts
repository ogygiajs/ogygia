/**
 * The messages `@ogygia/federation/tools` throws: a Node script reads them, so they are always
 * worded.
 *
 *   throw new OgygiaError('federation_catalog_invalid', { widget: 'card' });
 *
 * @packageDocumentation
 */
import { define_messages, prose, type MessagesOf } from '@ogygia/core/internal/messages';

/** The errors: `throw new OgygiaError(code, args)`. */
export const FEDERATION_TOOLS_ERRORS = {
	federation_catalog_invalid: {
		text: (a: { widget: string }): string =>
			`widgetStubs() refused the catalog: widget ${a.widget}'s \`props\` is not a list of names.`,
		details: (): string => prose`
			A widget catalog lists each widget's props as a list of strings (\`{ props: ['title'] }\`).
			\`widgetStubs()\` writes a type from each name, so a catalog with anything else there is
			refused rather than written. \`probePeer()\` already reads such a peer's catalog as none.
		`
	},
	federation_tools_bad_option: {
		text: (a: { name: string; value: string }): string =>
			`probePeer() refused \`${a.name}: ${a.value}\`: it takes a finite number. Nothing was sent.`,
		details: (): string => prose`
			\`probePeer()\` checks its options before it sends anything. \`timeout\` is a finite number
			of milliseconds; one past what a timer holds (about 24.8 days) is held at that.
		`
	}
};

type Own = MessagesOf<typeof FEDERATION_TOOLS_ERRORS, Record<string, never>>;
const own: Own = define_messages(FEDERATION_TOOLS_ERRORS, {});
/** `throw new OgygiaError(code, args)`, worded wherever it runs. */
export const OgygiaError: Own['OgygiaError'] = own.OgygiaError;
