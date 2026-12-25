import { line } from './messages.ts';

/** A bench case that threw, as its Heisenbench report says. */
export interface FailedCase {
	name: string;
	file: string;
	error: string;
}

/** A Heisenbench report, as far as the gate reads it. */
export type Report = {
	cases?: { name: string; file: string; error?: string | null }[];
};

/** Every case of `reports` whose run threw (its report carries an `error`). */
export function failed_cases(reports: readonly Report[]): FailedCase[] {
	const out: FailedCase[] = [];
	for (const r of reports)
		for (const c of r.cases ?? [])
			if (typeof c.error === 'string') out.push({ name: c.name, file: c.file, error: c.error });
	return out;
}

/** The gate's lines for the cases that threw: '' when none did. */
export function failed_cases_md(failed: readonly FailedCase[]): string {
	if (!failed.length) return '';
	const lines = failed.map((c) => `- \`${c.file}\` › ${c.name}: ${c.error.split('\n')[0]}`);
	const head = `**${failed.length} bench case${failed.length === 1 ? '' : 's'} threw.** A case that throws measures nothing; fix it so it runs:`;
	return ['', head, '', ...lines, ''].join('\n');
}

/** A bench file whose run left no report the gate can read: how it ended, what was wrong, its log. */
export interface NoReport {
	file: string;
	ended: string;
	problem: string;
	log: string;
}

/** How a process ended: its exit code, or the signal that ended it, or why it could not start. */
export type Ended = {
	readonly code: number | null;
	readonly signal: NodeJS.Signals | null;
	readonly error?: Error;
};

/** How a run ended, from its exit code, the signal that killed it, or why it could not start:
 *  `exited 1`, `killed by SIGKILL`, `could not start: spawn x ENOENT`. */
export function ended_of(e: Ended): string {
	if (e.error) return `could not start: ${e.error.message}`;
	return e.signal ? `killed by ${e.signal}` : `exited ${e.code ?? 1}`;
}

/** The error a run's `log` ends with: its last `…Error: …` line, else its last line, else ''. */
export function error_of(log: string): string {
	const lines = log
		.split('\n')
		.map((l) => l.trim())
		.filter((l) => l !== '' && !/^Node\.js v\d/.test(l));
	return lines.findLast((l) => /^[\w.]*Error\b[^:]*:/.test(l)) ?? lines.at(-1) ?? '';
}

/** The report at `path` (`text`, or `null` when there is none) as the gate reads it, or what is wrong
 *  with it: none written (with the run's error, from its `log`), not JSON, no cases, a case that is not
 *  `{ name, file, error? }` (an error is text, or null when the case ran), or written by a
 *  `run` that failed with no case in it that threw. Heisenbench exits 1 when a case throws, and the
 *  gate fails on that case; any other failure (a signal, an error outside any case) may have cut the
 *  report short, so the gate does not read it. */
export function report_of(
	path: string,
	text: string | null,
	log: string,
	run: Ended
): { report: Report } | { problem: string } {
	if (text === null) {
		const error = error_of(log);
		return {
			problem: `it wrote no report, and ${error ? `its error is ${error}` : 'printed no error'}`
		};
	}
	let report: unknown;
	try {
		report = JSON.parse(text);
	} catch (e) {
		return {
			problem: `its report ${path} is not JSON (${(e as Error).message})`
		};
	}
	const cases = (report as Report | null)?.cases;
	if (!Array.isArray(cases) || cases.length === 0)
		return { problem: `its report ${path} has no cases` };
	const malformed = cases.find((c: unknown) => !is_case(c));
	if (malformed !== undefined)
		return { problem: `its report ${path} has a malformed case: ${JSON.stringify(malformed)}` };
	const ok = run.code === 0 && run.signal === null && !run.error;
	if (!ok && !cases.some((c) => typeof c.error === 'string')) {
		const error = error_of(log);
		return {
			problem: `it failed though no case in its report ${path} threw${error ? `, and its error is ${error}` : ''}`
		};
	}
	return { report: report as Report };
}

/** Whether `c` is a case the gate can read: a text `name` and `file`, and an `error` that is text,
 *  null or absent. */
function is_case(c: unknown): c is NonNullable<Report['cases']>[number] {
	if (typeof c !== 'object' || c === null || Array.isArray(c)) return false;
	const { name, file, error } = c as Record<string, unknown>;
	return (
		typeof name === 'string' &&
		typeof file === 'string' &&
		(error === undefined || error === null || typeof error === 'string')
	);
}

/** The gate's lines for the bench files that left no report it can read: '' when every one did. */
export function no_report_md(missing: readonly NoReport[]): string {
	if (!missing.length) return '';
	const lines = missing.map((m) => `- ${line('bench_no_report', m).replace('\n', '\n  ')}`);
	const head = `**${missing.length} bench file${missing.length === 1 ? '' : 's'} left no report the gate can read.** What ${missing.length === 1 ? 'it runs counts' : 'they run count'} as not run by a bench; fix ${missing.length === 1 ? 'it' : 'each'} so it runs to the end:`;
	return ['', head, '', ...lines, ''].join('\n');
}
