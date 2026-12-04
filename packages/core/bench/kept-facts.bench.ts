// A hole request's side of a page view's kept facts: who asks (`visitor_of` over its cookies and
// headers), where its page view kept them (`facts_address`), the store's answer, hit and miss, and
// a hit's own copy of the data (its kept devalue text parsed again).
// The page side: a page render's devalue text of its data, its version (`facts_version`) and the
// keep.
import { bench } from '@bench/heisenbench/bench';
import { parse } from 'devalue';
import { devalue_text } from '../src/server/devalue-text.ts';
import {
	browser_of,
	cookie_jar,
	facts_address,
	facts_version,
	jar_after,
	KeptFacts,
	visitor_of,
	type KeptPage
} from '../src/server/kept-facts.ts';

const PAGE = new URL('https://app.test/shop/item-7?ref=home');
const COOKIE = 'session=4f1c2b9e8d7a6b5c; theme=dark; consent=1; ab=variant-b; locale=en';
const HEADERS = new Headers({
	cookie: COOKIE,
	'accept-language': 'en-US,en;q=0.9',
	'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36'
});
const DATA = {
	locale: 'en',
	user: { id: 42, name: 'A visitor', plan: 'pro' },
	nav: Array.from({ length: 40 }, (_, i) => ({ href: `/section-${i}`, label: `Section ${i}` }))
};
const TEXT = devalue_text(DATA, {});

function kept_page(stamp: number): KeptPage {
	return {
		text: TEXT,
		url: PAGE.href,
		route: { id: '/shop/[slug]' },
		params: {},
		browser: browser_of(HEADERS, '198.51.100.4'),
		stamp
	};
}

/** A store that kept 200 page views' facts, one of them this visitor's. */
function warm(): { version: string } {
	KeptFacts.reset();
	const version = facts_version(TEXT, true);
	const stamp = KeptFacts.get().now();
	for (let i = 0; i < 199; i++)
		KeptFacts.get().keep(facts_address(`visitor-${i}`, PAGE, version), kept_page(stamp));
	const me = visitor_of(cookie_jar(COOKIE), HEADERS, '198.51.100.4');
	KeptFacts.get().keep(facts_address(me, PAGE, version), kept_page(stamp));
	return { version };
}

bench(
	'kept facts: 50 hole requests find their page view’s facts and parse their own copy',
	({ version }) => {
		for (let i = 0; i < 50; i++) {
			const visitor = visitor_of(cookie_jar(COOKIE), HEADERS, '198.51.100.4');
			const kept = KeptFacts.get().at(facts_address(visitor, PAGE, version));
			if (kept) {
				parse(kept.text, {});
			}
		}
	},
	{ setup: warm }
);

bench(
	'kept facts: 50 hole requests from another browser miss',
	({ version }) => {
		for (let i = 0; i < 50; i++) {
			const visitor = visitor_of(cookie_jar(`${COOKIE}; other=${i}`), HEADERS, '203.0.113.9');
			KeptFacts.get().at(facts_address(visitor, PAGE, version));
		}
	},
	{ setup: warm }
);

bench(
	'kept facts: 20 page views write their data, version it and keep it, one setting a cookie',
	() => {
		for (let i = 0; i < 20; i++) {
			const text = devalue_text(DATA, {});
			const version = facts_version(text, true);
			const jar = jar_after(cookie_jar(COOKIE), i === 0 ? ['session=new; Path=/; HttpOnly'] : []);
			KeptFacts.get().keep(
				facts_address(visitor_of(jar, HEADERS, '198.51.100.4'), PAGE, version),
				kept_page(KeptFacts.get().now())
			);
		}
	},
	{ setup: warm }
);

bench(
	'kept facts: 20 writes from one browser',
	() => {
		for (let i = 0; i < 20; i++) KeptFacts.get().wrote(browser_of(HEADERS, '198.51.100.4'));
	},
	{ setup: warm }
);
