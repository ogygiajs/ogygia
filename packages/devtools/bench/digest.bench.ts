// A profile's digest, as an agent or a script reads it: the plan, the slow patterns with their
// lines, the drill-down, the ledger and what changed since the last profile, over the six report
// shapes the MCP's twin test pins (one with everything, parent chains, a forecast, a since that is
// the same and one that reorders, and an older report with none of it), plus loads whose fills no
// page reads, each found at its first source line.
import { bench } from '@bench/heisenbench/bench';
import reports from '../../cli/test/__twin__/reports.json' with { type: 'json' };
import { profileDigest, type ProfileReport } from '../src/report.ts';

const UNREAD = {
	target: { page: '/', runs: [40, 42] },
	drill: {
		label: 'page',
		ms: 80,
		kind: 'route',
		children: Array.from({ length: 6 }, (_, i) => ({
			label: `load ${i}`,
			ms: 10 + i,
			kind: 'load',
			fills: [{ key: `item${i % 3}`, read: false }],
			children: [
				{ label: 'call', ms: 5, kind: 'call', children: [] },
				{ label: 'line', ms: 4, kind: 'line', at: `src/routes/+page.server.ts:${i + 3}` }
			]
		}))
	}
} as unknown as ProfileReport;

const ALL = [...(Object.values(reports) as unknown as ProfileReport[]), UNREAD];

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
