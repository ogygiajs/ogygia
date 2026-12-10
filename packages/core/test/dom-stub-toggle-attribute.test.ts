import { expect, it } from 'vitest';
import { el } from './_stubs/dom.ts';

it('the DOM stub toggles an attribute as a browser does, so the viewport watch runs in the benches', () => {
	const box = el('<div></div>');
	expect(box.toggleAttribute('data-x')).toBe(true);
	expect(box.getAttribute('data-x')).toBe('');
	expect(box.toggleAttribute('data-x')).toBe(false);
	expect(box.hasAttribute('data-x')).toBe(false);
	expect(box.toggleAttribute('data-x', false)).toBe(false);
	expect(box.hasAttribute('data-x')).toBe(false);
	box.setAttribute('data-x', 'kept');
	expect(box.toggleAttribute('data-x', true)).toBe(true);
	expect(box.getAttribute('data-x')).toBe('kept');
});
