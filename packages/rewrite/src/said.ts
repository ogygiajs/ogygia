/**
 * What the realm has started to say and not said yet. Saying something waits on the wording chunk
 * (./messages.ts), which no wait of the page ever waits on: an answer held for the restorer goes on
 * whether the wording loads late, never, or the console throws. A test that checks what was said
 * awaits `settled()` instead of a clock.
 */
export class Saying {
	#all: Promise<void> = Promise.resolve();

	/** Track one saying: `print` settles when it is said, or could not be. */
	add(print: Promise<unknown>): void {
		this.#all = Promise.allSettled([this.#all, print]).then(() => {});
	}

	/** Settles once everything started so far has been said, or could not be (internal: tests). */
	settled(): Promise<void> {
		return this.#all;
	}
}

/** The realm's one record of what it is still saying. */
export const saying: Saying = new Saying();
