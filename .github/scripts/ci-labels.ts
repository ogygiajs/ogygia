// THE CI LABELS (heisenbench.yml, pkg-pr-new.yml and coverage.yml ask it): which opt-in job sets a
// pull request runs. Each is turned on only by a `ci:*` label someone adds by hand; no PR earns one,
// so an unlabelled PR runs none of them. (Firefox and WebKit are no opt-in set: e2e.yml runs them on
// every PR, and they block `ci ok`. The unmeasured gate is a rule, not a set: every PR runs it.)
//
//   ci:bench     Heisenbench and the app benchmark (which needs the preview, so it publishes too)
//   ci:preview   pkg.pr.new
//   ci:coverage  coverage.yml
//   ci:full      every opt-in set (and mfe-built.yml)
//
//   node .github/scripts/ci-labels.ts --runs bench   exit 0 when the PR's labels turn the set on
// Reads LABELS (the PR's labels, JSON) from the env. Run by plain node.
import { runs } from './ci-stack.ts';

const args = process.argv.slice(2);
if (args[0] !== '--runs')
	throw new Error('ci-labels: usage: ci-labels.ts --runs <bench|preview|coverage>');
const carried: string[] = JSON.parse(process.env.LABELS || '[]');
process.exit(runs(args[1] ?? '', carried) ? 0 : 1);
