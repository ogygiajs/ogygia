// The theme toggle flips light and dark on the root's `data-theme`. A choice that differs from the
// device's color scheme is set and kept in localStorage; one that matches it clears both. With View
// Transitions it flips inside one, marking the root `data-ph-switching` until it ends; with reduced
// motion (or none) it flips at once.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ThemeToggle from '../../src/site/components/ThemeToggle.svelte';

const root = document.documentElement;
const theme = () => root.getAttribute('data-theme');

function toggle(props: { key?: string } = {}) {
	const target = document.createElement('div');
	document.body.append(target);
	const app = mount(ThemeToggle, { target, props });
	flushSync();
	const button = target.querySelector<HTMLButtonElement>('.og-theme-toggle')!;
	return { button, done: () => unmount(app) };
}

/** View Transitions, for one test: each call runs its update at once and ends when `end` is called. */
function transitions() {
	let end: (ok: boolean) => void = () => {};
	const calls: number[] = [];
	Object.defineProperty(document, 'startViewTransition', {
		configurable: true,
		value: (update: () => void) => {
			calls.push(1);
			update();
			const finished = new Promise<void>((res, rej) => {
				end = (ok) => (ok ? res() : rej(new Error('skipped')));
			});
			return { finished };
		}
	});
	return { calls, end: (ok = true) => end(ok) };
}

/** No View Transitions in this browser, for one test. */
function no_transitions() {
	Object.defineProperty(document, 'startViewTransition', { configurable: true, value: undefined });
}

/** The device's media, for one test: reduced motion and the color scheme, which `change` flips. */
function device({ reduce = true, dark = false } = {}) {
	const listeners = new Set<() => void>();
	const scheme = {
		get matches() {
			return dark;
		},
		addEventListener: (_: string, fn: () => void) => listeners.add(fn),
		removeEventListener: (_: string, fn: () => void) => listeners.delete(fn)
	} as unknown as MediaQueryList;
	const real = window.matchMedia.bind(window);
	vi.spyOn(window, 'matchMedia').mockImplementation((q: string) =>
		q === '(prefers-reduced-motion: reduce)'
			? ({ matches: reduce } as MediaQueryList)
			: q === '(prefers-color-scheme: dark)'
				? scheme
				: real(q)
	);
	return {
		change(to_dark: boolean) {
			dark = to_dark;
			for (const fn of listeners) fn();
		},
		listening: () => listeners.size
	};
}

const pressed = (button: HTMLButtonElement) => button.getAttribute('aria-pressed');

const settle = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
	Reflect.deleteProperty(document, 'startViewTransition');
	vi.restoreAllMocks();
	root.removeAttribute('data-theme');
	root.removeAttribute('data-ph-switching');
	localStorage.clear();
	document.body.replaceChildren();
});

describe('ThemeToggle', () => {
	it('flips to the theme the device does not use and keeps it, then back to the device and forgets it', async () => {
		no_transitions();
		device({ dark: false });
		const t = toggle();
		expect([theme(), pressed(t.button)]).toEqual([null, 'false']);
		t.button.click();
		flushSync();
		expect([theme(), localStorage.getItem('og-theme'), pressed(t.button)]).toEqual([
			'dark',
			'dark',
			'true'
		]);
		t.button.click();
		flushSync();
		expect([theme(), localStorage.getItem('og-theme'), pressed(t.button)]).toEqual([
			null,
			null,
			'false'
		]);
		await t.done();
	});

	it('on a dark device, the first flip keeps light', async () => {
		no_transitions();
		device({ dark: true });
		const t = toggle();
		expect(pressed(t.button)).toBe('true');
		t.button.click();
		expect([theme(), localStorage.getItem('og-theme')]).toEqual(['light', 'light']);
		await t.done();
	});

	it('follows the device once the choice is forgotten, and lets go of it when unmounted', async () => {
		no_transitions();
		const d = device({ dark: false });
		const t = toggle();
		d.change(true);
		flushSync();
		expect([theme(), pressed(t.button)]).toEqual([null, 'true']);
		t.button.click();
		expect([theme(), localStorage.getItem('og-theme')]).toEqual(['light', 'light']);
		await t.done();
		expect(d.listening()).toBe(0);
	});

	it('starts from a theme set before it, as the head script does', async () => {
		no_transitions();
		device({ dark: false });
		root.setAttribute('data-theme', 'dark');
		const t = toggle();
		expect(pressed(t.button)).toBe('true');
		t.button.click();
		expect([theme(), localStorage.getItem('og-theme')]).toEqual([null, null]);
		await t.done();
	});

	it('keeps the choice under its own key', async () => {
		no_transitions();
		device({ dark: false });
		const t = toggle({ key: 'my-theme' });
		t.button.click();
		expect([localStorage.getItem('my-theme'), localStorage.getItem('og-theme')]).toEqual([
			'dark',
			null
		]);
		await t.done();
	});

	it('still flips the theme when storage refuses', async () => {
		no_transitions();
		device({ dark: false });
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new DOMException('denied', 'SecurityError');
		});
		const t = toggle();
		t.button.click();
		expect(theme()).toBe('dark');
		await t.done();
	});

	it('flips inside a View Transition and marks the root until it ends', async () => {
		device({ reduce: false, dark: false });
		const vt = transitions();
		const t = toggle();
		t.button.click();
		expect(vt.calls.length).toBe(1);
		expect(theme()).toBe('dark');
		expect(root.hasAttribute('data-ph-switching')).toBe(true);
		vt.end();
		await settle();
		expect(root.hasAttribute('data-ph-switching')).toBe(false);
		t.button.click();
		vt.end(false);
		await settle();
		expect(root.hasAttribute('data-ph-switching')).toBe(false);
		await t.done();
	});

	it('flips at once, with no View Transition, under reduced motion', async () => {
		device({ reduce: true, dark: false });
		const vt = transitions();
		const t = toggle();
		t.button.click();
		expect(vt.calls.length).toBe(0);
		expect(theme()).toBe('dark');
		expect(root.hasAttribute('data-ph-switching')).toBe(false);
		await t.done();
	});
});

describe('ThemeToggle during a theme switch', () => {
	it('drops the view-transition name an app gave an element while the root is switching', async () => {
		const { done } = toggle();
		const named = document.createElement('div');
		named.style.viewTransitionName = 'app-hero';
		document.body.append(named);
		try {
			expect(getComputedStyle(named).viewTransitionName).toBe('app-hero');
			root.setAttribute('data-ph-switching', '');
			expect(getComputedStyle(named).viewTransitionName).toBe('none');
			root.removeAttribute('data-ph-switching');
			expect(getComputedStyle(named).viewTransitionName).toBe('app-hero');
		} finally {
			named.remove();
			root.removeAttribute('data-ph-switching');
			await done();
		}
	});
});
