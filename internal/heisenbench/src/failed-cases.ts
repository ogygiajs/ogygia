/** A bench case that threw, as its Heisenbench report says. */
export interface FailedCase {
	name: string;
	file: string;
	error: string;
}

type Report = { cases?: { name: string; file: string; error?: string }[] };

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

/** A bench file whose run wrote no report: how it ended, its error, and its log. */
export interface NoReport {
	file: string;
	status: number;
	error: string;
	log: string;
}

/** The error a run's `log` ends with: its last `…Error: …` line, else its last line, else ''. */
export function error_of(log: string): string {
	const lines = log
		.split('\n')
		.map((l) => l.trim())
		.filter((l) => l !== '' && !/^Node\.js v\d/.test(l));
	return lines.findLast((l) => /^[\w.]*Error\b[^:]*:/.test(l)) ?? lines.at(-1) ?? '';
}

/** The gate's lines for the bench files that wrote no report: '' when every one wrote one. */
export function no_report_md(missing: readonly NoReport[]): string {
	if (!missing.length) return '';
	const lines = missing.map(
		(m) =>
			`- \`${m.file}\` (exited ${m.status}): ${m.error || 'no error printed'}; its log: \`${m.log}\``
	);
	const head = `**${missing.length} bench file${missing.length === 1 ? '' : 's'} wrote no report.** What ${missing.length === 1 ? 'it runs counts' : 'they run count'} as not run by a bench; fix ${missing.length === 1 ? 'it' : 'each'} so it runs to the end:`;
	return ['', head, '', ...lines, ''].join('\n');
}
