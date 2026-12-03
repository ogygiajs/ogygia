// A HOLE THAT LOADS AT ONCE IS ASKED FOR ONCE, IN EVERY ENGINE (#404). Its request still starts
// during the HTML parse, before the runtime is even in, and the runtime takes that request over:
// the page's load holes go in one batch, no second ask. (A fetch preload did the early start before,
// and WebKit never hands one to a later fetch(): every hole was asked, and rendered, twice there.)
//
//   pnpm exec playwright test hole-early-start
import { test, check } from '@ogygia/tooling/e2e';
import { ENDPOINT_PATH_RE } from '@ogygia/tooling/e2e/re.ts';

const RUNTIME_RE = /\/og-runtime[^/]*\.js(?:\?|$)/;

test('three load holes: one batch, started before the runtime is in', async ({ page }) => {
	const asked: { url: string; method: string; at: number; body: string }[] = [];
	page.on('request', (r) => {
		if (ENDPOINT_PATH_RE.test(new URL(r.url()).pathname))
			asked.push({ url: r.url(), method: r.method(), at: Date.now(), body: r.postData() ?? '' });
	});
	// the runtime is held back: whatever asks for a hole before it lands is the page's early start
	let runtime_in = Infinity;
	await page.route(RUNTIME_RE, async (route) => {
		await new Promise((r) => setTimeout(r, 1500));
		runtime_in = Date.now();
		await route.continue();
	});
	await page.goto('/frame-batch', { waitUntil: 'load' });
	await page.waitForFunction(
		() =>
			document.querySelectorAll('ogygia-region[render="defer"] [data-server-greeting]').length ===
			3,
		null,
		{ timeout: 15_000 }
	);
	await page.waitForTimeout(500);
	check(
		'one request for the three holes: a batch POST',
		asked.length === 1 && asked[0].method === 'POST',
		JSON.stringify(asked.map((a) => a.method))
	);
	const calls = JSON.parse(asked[0].body) as string[];
	check(
		'the batch asks for each hole once',
		calls.length === 3 && new Set(calls).size === 3,
		calls.join('\n')
	);
	check(
		'the batch started before the runtime landed (the early start)',
		asked[0].at < runtime_in,
		JSON.stringify({ runtime_in, at: asked[0].at })
	);
});
