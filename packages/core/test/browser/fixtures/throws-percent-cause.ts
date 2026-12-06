// An island module whose component throws an error whose message holds `%60c`, as a URL-encoded
// backtick does: what a console format string would read as a directive.
export default function ThrowsPercentCause(): never {
	throw new Error('a cause with %60c in it');
}
