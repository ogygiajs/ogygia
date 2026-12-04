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

function choose_file(input: HTMLInputElement): void {
	const files = new DataTransfer();
	files.items.add(new File(['hello'], 'notes.txt', { type: 'text/plain' }));
	input.files = files.files;
}

afterEach(() => {
	for (const el of document.querySelectorAll('ogygia-region')) el.remove();
});

describe('form continuity and file inputs', () => {
	const FORM = '<input type="file" id="file"><input id="after">';

	it('a chosen file is not kept, and the fields after it still come back', () => {
		const typed = markup('/file.js', FORM);
		choose_file(typed.querySelector<HTMLInputElement>('#file')!);
		typed.querySelector<HTMLInputElement>('#after')!.value = 'kept after the file';
		snapshot_forms(document.body, '/upload');
		typed.remove();

		const again = markup('/file.js', FORM);
		expect(() => arm_form_restore('/upload')).not.toThrow();

		expect(again.querySelector<HTMLInputElement>('#file')!.value).toBe('');
		expect(again.querySelector<HTMLInputElement>('#after')!.value).toBe('kept after the file');
	});

	it('a value saved from a text field is never put into a file input that now stands there, and the fields after it still come back', () => {
		const typed = markup('/swap.js', '<input id="first"><input id="after">');
		typed.querySelector<HTMLInputElement>('#first')!.value = 'C:\\notes.txt';
		typed.querySelector<HTMLInputElement>('#after')!.value = 'kept after the file';
		snapshot_forms(document.body, '/swapped');
		typed.remove();

		const again = markup('/swap.js', FORM);
		expect(() => arm_form_restore('/swapped')).not.toThrow();

		expect(again.querySelector<HTMLInputElement>('#file')!.value).toBe('');
		expect(again.querySelector<HTMLInputElement>('#after')!.value).toBe('kept after the file');
	});
});
