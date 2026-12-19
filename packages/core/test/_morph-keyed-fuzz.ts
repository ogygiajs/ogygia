// A seeded generator of two child lists for the keyed morph: keyed items (with keys that repeat),
// key-less elements, text and comments. The morph from the first list to the second must leave the
// second list's markup. Node and browser tests share it, so both print the seed that failed.

export const KEYED_FUZZ_SEEDS = 400;

function mulberry32(seed: number): () => number {
	let a = seed;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function items(rand: () => number, tag: string): string {
	const count = Math.floor(rand() * 9);
	const html: string[] = [];
	let after_text = false;
	for (let i = 0; i < count; i++) {
		const pick = rand();
		const key = Math.floor(rand() * 5);
		const body = `${tag}${i}`;
		if (pick >= 0.75 && pick < 0.9 && !after_text) {
			html.push(`text ${body}`);
			after_text = true;
			continue;
		}
		after_text = false;
		if (pick < 0.45) html.push(`<li data-key="k${key}">${body}</li>`);
		else if (pick < 0.6) html.push(`<span id="s${key % 3}">${body}</span>`);
		else if (pick < 0.75) html.push(`<p>${body}</p>`);
		else html.push(`<!--${body}-->`);
	}
	return html.join('');
}

export function keyed_fuzz_case(seed: number): { from: string; to: string } {
	const rand = mulberry32(seed);
	return { from: items(rand, 'old'), to: items(rand, 'new') };
}
