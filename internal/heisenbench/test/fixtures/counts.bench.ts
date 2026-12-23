// @why the stand-in Heisenbench counts this in place of each bench file, so a full gate run takes seconds (test: no-report.test.ts)
import { bench } from '@bench/heisenbench/bench';

bench('one small sum', () => [1, 2, 3].reduce((a, b) => a + b, 0));
