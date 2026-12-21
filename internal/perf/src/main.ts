/**
 * The perf and bisect runners from the command line, unpublished since 0.18:
 * `node --import ./internal/heisenbench/src/macro-hook.ts internal/perf/src/main.ts perf --url … --pages …` or `… bisect --good … --page …`.
 */
import { runBisect, runPerf } from './cli.ts';

const [command, ...argv] = process.argv.slice(2);
if (command === 'perf') process.exitCode = await runPerf(argv);
else if (command === 'bisect') process.exitCode = await runBisect(argv);
else {
	process.stderr.write(
		'usage: node --import ./internal/heisenbench/src/macro-hook.ts internal/perf/src/main.ts perf|bisect [options]\n'
	);
	process.exitCode = 1;
}
