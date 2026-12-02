import { define_messages, prose, type MessagesOf } from '@ogygia/core/internal/messages';

/** The errors: `throw new OgygiaError(code, args)`. The codes keep their `cli_` names from the
 *  published command, so the pages old logs link to stay. */
export const PERF_ERRORS = {
	cli_server_port_busy: {
		text: (a: { url: string; port: number; ms: number }): string => prose`
			port ${a.port} (${a.url}) is still held by another process after ${a.ms} ms: the server
			was not started.
		`,
		details: (): string => prose`
			The bisect runner (the \`ogygia bisect\` command until 0.17; the command was removed in
			0.18) starts each commit's server (\`--start\`) on the port of \`--url\`, and
			waits for that port to be free first: a server still on it would answer the readiness
			check, and bisect would measure that server instead of the commit's. Its own servers are
			gone before the next one starts, so the process on the port is someone else's (a server
			left running in another terminal, an earlier run): stop it, or point \`--url\` at a free
			port.
		`
	},
	cli_server_exited_early: {
		text: (a: { cmd: string; how: string; output: string }): string => prose`
			the server (${a.cmd}) exited before it answered (${a.how}). Its last output:

			${a.output || '(none)'}
		`,
		details: (): string => prose`
			The bisect runner (the \`ogygia bisect\` command until 0.17; the command was removed in
			0.18) started the commit's server with \`--start\` and it exited before
			\`--url\` answered: a server that cannot take its port (EADDRINUSE), a build output that
			is not there, or a crash on boot. Its output says which. The commit is skipped.
		`
	},
	cli_server_not_ready: {
		text: (a: { url: string; ms: number; output: string }): string => prose`
			the server did not answer at ${a.url} within ${a.ms} ms, and was stopped. Its last output:

			${a.output || '(none)'}
		`,
		details: (): string => prose`
			The bisect runner (the \`ogygia bisect\` command until 0.17; the command was removed in
			0.18) polls \`--url\` until the commit's server answers (any status under 500),
			for up to \`--ready\` ms. A server that takes longer to boot needs a larger \`--ready\`; one
			that listens on another port needs \`--url\` to name that port. The commit is skipped.
		`
	}
};

/** The warnings: `warn(code, args, ...rest)`. */
export const PERF_WARNINGS = {};

type Own = MessagesOf<typeof PERF_ERRORS, typeof PERF_WARNINGS>;
const own: Own = define_messages(PERF_ERRORS, PERF_WARNINGS);
/** `throw new OgygiaError(code, args)`; `warn(code, args, ...rest)` logs; `line(code, args)` is the
 *  line as a string. The runners run in Node, never in a page, so the wording prints in every
 *  build, then the code's page. */
export const OgygiaError: Own['OgygiaError'] = own.OgygiaError;
export const warn: Own['warn'] = own.warn;
export const line: Own['line'] = own.line;
