// @why the stand-in Heisenbench counts this for one bench file, so its report holds a case that threw (test: no-report.test.ts › a bench case that throws fails the full gate, though its file wrote a report)
import { bench } from '@bench/heisenbench/bench';

bench('a case that throws', () => {
	throw new Error('a case threw');
});
