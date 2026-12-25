import { define_messages, type MessagesOf } from '../../../packages/core/src/contract/messages.ts';
import { prose } from '../../../packages/core/src/contract/prose.ts';

/** The errors of the bench gate (./unmeasured.ts): `line(code, args)`. */
export const HEISENBENCH_ERRORS = {
	bench_no_report: {
		text: (a: { file: string; ended: string; problem: string; log: string }): string => prose`
			the bench file ${a.file} (${a.ended}) left no report the gate can read: ${a.problem}. Its
			log: ${a.log}
		`,
		details: (): string => prose`
			The unmeasured gate (\`internal/heisenbench/src/unmeasured.ts\`) runs each bench file and
			reads the report it writes, a JSON object with a \`cases\` list. A file that writes no
			report, writes one that is not JSON, or writes one with no cases or a malformed case (one
			that is not an object with a text \`name\` and \`file\`) measures nothing, so the
			functions it runs would count as not run by a bench and the gate could pass on them; it
			fails instead, and names the file. So does a file whose run fails (exits non-zero, or is
			killed) after writing a report where no case threw: something outside the cases failed,
			and the report may be cut short. (A case that throws fails the gate on its own.)

			The message says how the run ended (its exit code, or the signal that killed it, such as
			\`SIGKILL\` from a machine out of memory) and what was wrong with its report. The run's log
			holds its output: fix the bench file so it runs to the end and its cases run.
		`
	}
};

/** The warnings: none. */
export const HEISENBENCH_WARNINGS = {};

type Own = MessagesOf<typeof HEISENBENCH_ERRORS, typeof HEISENBENCH_WARNINGS>;
const own: Own = define_messages(HEISENBENCH_ERRORS, HEISENBENCH_WARNINGS);
/** A code's line as a string: its wording, then its page. The gate runs in Node, never in a page,
 *  so the wording prints in every run. */
export const line: Own['line'] = own.line;
