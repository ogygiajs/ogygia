// The errors `@ogygia/federation/tools` throws, worded as a Node script prints them: a catalog whose
// props are not names, and a timeout that is not a number, each with its page's details.
import { bench } from '@bench/heisenbench/bench';
import { FEDERATION_TOOLS_ERRORS } from '../src/tools-messages.ts';

bench(
	'federation tools messages: a bad catalog and a bad timeout, worded with their details',
	({ peers }) => {
		const e = FEDERATION_TOOLS_ERRORS;
		let n = 0;
		for (let i = 0; i < peers; i++) {
			n += e.federation_catalog_invalid.text({ widget: `widget-${i}` }).length;
			n += e.federation_tools_bad_option.text({ name: 'timeout', value: 'NaN' }).length;
		}
		return (
			n +
			e.federation_catalog_invalid.details().length +
			e.federation_tools_bad_option.details().length
		);
	},
	{ setup: () => ({ peers: 12 }), scale: (_ctx, k) => ({ peers: 12 * k }) }
);
