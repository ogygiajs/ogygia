/**
 * What `memo()` (./memo.ts) and the file store (./store.ts) say. A table of its own, so a server
 * bundle that keeps files (`@ogygia/image`'s endpoint, a route that calls `memo()`) carries these
 * few messages, not the build's whole table (./messages.ts lists them with the rest).
 *
 * @packageDocumentation
 */
import { define_messages, prose, type MessagesOf } from '@ogygia/core/contract';

const BUG = 'An ogygia bug: please report it with the file that shows it.';

/** The errors: `throw new OgygiaError(code, args)`. */
export const MEMO_ERRORS = {
	memo_not_bytes: {
		text: (a: { got: string }): string =>
			`memo(): the function that makes the bytes returned ${a.got}, not a Uint8Array. Nothing was kept.`,
		details: (): string => prose`
			\`memo(key, make)\` keeps the bytes \`make\` returns on disk, so the next build reads them
			instead of making them again. It keeps bytes only: return a \`Uint8Array\` (a Node
			\`Buffer\` is one). For text, encode it: \`new TextEncoder().encode(text)\`. The call
			failed, and the next call with the key runs \`make\` again.
		`
	},
	memo_stale: {
		text: (): string => `memo(): the shared run of a key ended without an answer. ${BUG}`,
		details: (): string => prose`
			Every caller of one key waits on one run of its \`make\`. That run ended without giving
			its bytes or its error, which no caller asks for. ${BUG}
		`
	}
};

/** The warnings: `warn(code, args)`. */
export const MEMO_WARNINGS = {
	build_store_write_failed: {
		text: (a: { dir: string; reason: string }): string =>
			`the build's file store ${a.dir} could not keep a file (${a.reason}): its bytes are made again next time.`,
		details: (): string => prose`
			\`memo()\` keeps the bytes it made on disk, under \`node_modules/.ogygia/memo/\`, so the
			next build reads them instead of making them again. Writing there failed: a full disk, a
			read-only install, or a quota. The bytes were still answered, so the page is right; only
			the next build makes them again. Said once until a write works again. Free space, or make
			\`node_modules/.ogygia\` writable.
		`
	}
};

type Memo = MessagesOf<typeof MEMO_ERRORS, typeof MEMO_WARNINGS>;
const said: Memo = define_messages(MEMO_ERRORS, MEMO_WARNINGS);
export const OgygiaError: Memo['OgygiaError'] = said.OgygiaError;
export const warn: Memo['warn'] = said.warn;
