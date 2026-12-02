// A profile's digest, as an agent or a script reads it: the plan, the slow patterns with their
// lines, the drill-down, the ledger and what changed since the last profile, over the six report
// shapes the MCP's twin test pins (one with everything, parent chains, a forecast, a since that is
// the same and one that reorders, and an older report with none of it).
import { bench } from '@bench/heisenbench/bench';
import reports from '../../cli/test/__twin__/reports.json' with { type: 'json' };
import { profileDigest, type ProfileReport } from '../src/report.ts';

const ALL = Object.values(reports) as unknown as ProfileReport[];

bench(
	'profile digest: each report shape, its plan, patterns, drill, ledger and since',
	({ list }) => {
		let n = 0;
		for (const report of list) n += profileDigest(report).length;
		return n;
	},
	{
		setup: () => ({ list: ALL }),
		scale: (ctx, k) => ({ list: Array.from({ length: k }, () => ctx.list).flat() })
	}
);
