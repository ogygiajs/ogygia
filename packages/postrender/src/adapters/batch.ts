/**
 * The URL purges an edge is asked for in one turn, sent as one purge call of at most `max` URLs.
 * An invalidation fans its pages out to every edge at once (a tag that named a thousand pages, the
 * old build's pages after a deploy), so a call per URL would be a thousand calls to the CDN's API.
 * Each caller hears how its own batch went.
 */
export class PurgeBatch {
	readonly #send: (urls: string[]) => Promise<void>;
	readonly #max: number;
	#open: string[] | null = null;
	#sent: Promise<void> = Promise.resolve();

	constructor(send: (urls: string[]) => Promise<void>, max: number) {
		this.#send = send;
		this.#max = max;
	}

	add(url: string): Promise<void> {
		if (!this.#open || this.#open.length >= this.#max) {
			const urls: string[] = [];
			this.#open = urls;
			this.#sent = Promise.resolve().then(() => {
				if (this.#open === urls) this.#open = null;
				return this.#send(urls);
			});
		}
		this.#open.push(url);
		return this.#sent;
	}
}
