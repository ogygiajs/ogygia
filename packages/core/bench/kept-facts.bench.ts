// A hole request's side of a page view's kept facts: who asks (`visitor_of` over its cookies and
// headers), where its page view kept them (`facts_address`), and the store's answer, hit and miss.
// The page side: a page render's version of its data (`facts_version`) and the keep.
import { bench } from '@bench/heisenbench/bench';
import {
	cookie_jar,
	facts_address,
	facts_version,
	jar_after,
	KeptFacts,
	visitor_of
} from '../src/server/kept-facts.ts';

const PAGE = new URL('https://app.test/shop/item-7?ref=home');
const COOKIE = 'session=4f1c2b9e8d7a6b5c; theme=dark; consent=1; ab=variant-b; locale=en';
const HEADERS = new Headers({
	cookie: COOKIE,
	'accept-language': 'en-US,en;q=0.9',
	'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36'
});
const DATA = JSON.stringify({
	locale: 'en',
	user: { id: 42, name: 'A visitor', plan: 'pro' },
	nav: Array.from({ length: 40 }, (_, i) => ({ href: `/section-${i}`, label: `Section ${i}` }))
});

/** A store that kept 200 page views' facts, one of them this visitor's. */
function warm(): { version: string } {
	KeptFacts.reset();
	const version = facts_version(DATA);
	const facts = { url: PAGE, params: {}, route: { id: '/shop/[slug]' }, data: {}, source: null };
	for (let i = 0; i < 199; i++)
		KeptFacts.get().keep(facts_address(`visitor-${i}`, PAGE, version), facts, DATA.length);
	const me = visitor_of(cookie_jar(COOKIE), HEADERS, '198.51.100.4');
	KeptFacts.get().keep(facts_address(me, PAGE, version), facts, DATA.length);
	return { version };
}

bench(
	'kept facts: 50 hole requests find their page view’s facts',
	({ version }) => {
		for (let i = 0; i < 50; i++) {
			const visitor = visitor_of(cookie_jar(COOKIE), HEADERS, '198.51.100.4');
			KeptFacts.get().at(facts_address(visitor, PAGE, version));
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
	'kept facts: 20 page views version their data and keep it, one setting a cookie',
	() => {
		for (let i = 0; i < 20; i++) {
			const version = facts_version(DATA);
			const jar = jar_after(cookie_jar(COOKIE), i === 0 ? ['session=new; Path=/; HttpOnly'] : []);
			const facts = { url: PAGE, params: {}, route: { id: null }, data: {}, source: null };
			KeptFacts.get().keep(
				facts_address(visitor_of(jar, HEADERS, '198.51.100.4'), PAGE, version),
				facts,
				DATA.length
			);
		}
	},
	{ setup: warm }
);
