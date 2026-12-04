import { afterEach, describe, expect, it } from 'vitest';
import { arm_form_restore, snapshot_forms } from '../../src/runtime/form-continuity.ts';

/** A hydrated region of `entry` holding the markup `html`. */
function markup(entry: string, html: string): Element {
	const el = document.createElement('ogygia-region');
	el.setAttribute('entry', entry);
	el.setAttribute('endpoint', '/islands');
	el.setAttribute('data-hydrated', '');
	el.innerHTML = html;
	document.body.append(el);
	return el;
}

function leave(): void {
	for (const el of document.querySelectorAll('ogygia-region')) el.remove();
}

afterEach(leave);

describe('form continuity and selects', () => {
	it('a page whose select was never touched saves nothing', () => {
		markup('/sel.js', '<select><option>a</option><option>b</option></select>');
		snapshot_forms(document.body, '/untouched select');
		leave();

		const again = markup(
			'/sel.js',
			'<select><option>a</option><option selected>b</option></select>'
		).querySelector('select')!;
		arm_form_restore('/untouched select');

		expect(again.value).toBe('b');
	});

	it('an untouched select whose default option is marked selected saves nothing', () => {
		markup('/sel2.js', '<select><option>a</option><option selected>b</option></select>');
		snapshot_forms(document.body, '/untouched marked select');
		leave();

		const again = markup('/sel2.js', '<select><option>a</option><option>b</option></select>');
		arm_form_restore('/untouched marked select');

		expect(again.querySelector('select')!.value).toBe('a');
	});

	it('a comment typed on one page survives many visits to a search page with an untouched filter', () => {
		markup('/post.js', '<textarea></textarea>').querySelector('textarea')!.value = 'my comment';
		snapshot_forms(document.body, '/post/1');
		leave();

		for (let q = 0; q < 25; q++) {
			markup('/search.js', '<select><option>all</option><option>new</option></select>');
			snapshot_forms(document.body, `/search?q=${q}`);
			leave();
		}

		const again = markup('/post.js', '<textarea></textarea>').querySelector('textarea')!;
		arm_form_restore('/post/1');

		expect(again.value).toBe('my comment');
	});

	it('a select the visitor changed comes back changed', () => {
		const html = '<select><option>a</option><option>b</option><option>c</option></select>';
		markup('/sel3.js', html).querySelector('select')!.value = 'c';
		snapshot_forms(document.body, '/changed select');
		leave();

		const again = markup('/sel3.js', html).querySelector('select')!;
		arm_form_restore('/changed select');

		expect(again.value).toBe('c');
	});

	it('a multiple select comes back with every option the visitor chose', () => {
		const html = '<select multiple><option>a</option><option>b</option><option>c</option></select>';
		const typed = markup('/multi.js', html).querySelector('select')!;
		typed.options[0]!.selected = true;
		typed.options[2]!.selected = true;
		snapshot_forms(document.body, '/multiple select');
		leave();

		const again = markup('/multi.js', html).querySelector('select')!;
		arm_form_restore('/multiple select');

		expect([...again.selectedOptions].map((o) => o.value)).toEqual(['a', 'c']);
	});
});

describe('form continuity gives a value back only to the same kind of field', () => {
	it('text saved where a submit button now sits leaves its label alone', () => {
		markup('/kind.js', '<input id="f">').querySelector('input')!.value = 'typed';
		snapshot_forms(document.body, '/text to submit');
		leave();

		const again = markup('/kind.js', '<input id="f" type="submit" value="Send">');
		arm_form_restore('/text to submit');

		expect(again.querySelector('input')!.value).toBe('Send');
	});

	it('text saved where a checkbox now sits leaves its value and checked state alone', () => {
		markup('/kind2.js', '<input id="f">').querySelector('input')!.value = 'typed';
		snapshot_forms(document.body, '/text to checkbox');
		leave();

		const box = markup('/kind2.js', '<input id="f" type="checkbox">').querySelector('input')!;
		arm_form_restore('/text to checkbox');

		expect(box.value).toBe('on');
		expect(box.checked).toBe(false);
	});

	it('an email field typed in comes back into the same email field', () => {
		const html = '<input type="email">';
		markup('/mail.js', html).querySelector('input')!.value = 'ada@example.com';
		snapshot_forms(document.body, '/email');
		leave();

		const again = markup('/mail.js', html).querySelector('input')!;
		arm_form_restore('/email');

		expect(again.value).toBe('ada@example.com');
	});
});
