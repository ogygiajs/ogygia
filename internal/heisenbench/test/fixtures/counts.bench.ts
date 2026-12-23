// @why the stand-in Heisenbench counts this in place of each bench file, so a full gate run takes seconds (test: no-report.test.ts › a bench file that throws after counting writes no report, and the full gate fails, naming the file, its exit, its error and its log)
import { bench } from '@bench/heisenbench/bench';

bench('one small sum', () => [1, 2, 3].reduce((a, b) => a + b, 0));
