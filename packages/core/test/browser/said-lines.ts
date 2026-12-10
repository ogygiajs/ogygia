/** The lines one console call said: an `OgygiaError`'s message, or a string argument (a failure
 *  said as `console.error('%s', text, error)`), each split into lines. */
export function said_lines(args: readonly unknown[]): string[] {
	const lines: string[] = [];
	for (const a of args)
		if (a instanceof Error && a.name === 'OgygiaError') lines.push(...a.message.split('\n'));
		else if (typeof a === 'string') lines.push(...a.split('\n'));
	return lines;
}

/** The codes one console call said, read from the links in its lines ({@link said_lines}). */
export function said_codes(args: readonly unknown[]): string[] {
	const codes: string[] = [];
	for (const line of said_lines(args)) {
		const at = /^https:\/\/ogygiajs\.dev\/e\/([a-z0-9_]+)(?:\?|$)/.exec(line);
		if (at) codes.push(at[1]!);
	}
	return codes;
}
