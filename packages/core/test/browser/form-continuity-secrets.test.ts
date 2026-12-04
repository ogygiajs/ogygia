// Form continuity never keeps a secret: not a password, a one-time code, card details, a field the
// page marked autocomplete="off", or a hidden token (#2274).
import { afterEach, describe, expect, it } from 'vitest';
import { arm_form_restore, snapshot_forms } from '../../src/runtime/form-continuity.ts';

/** A hydrated region of `entry` holding one input, shaped by `attrs`, inside a form when `form` has attributes. */
function region(
	entry: string,
	attrs: Record<string, string> = {},
	form?: Record<string, string>
): HTMLInputElement {
	const el = document.createElement('ogygia-region');
	el.setAttribute('entry', entry);
	el.setAttribute('endpoint', '/islands');
	el.setAttribute('data-hydrated', '');
	const input = document.createElement('input');
	for (const [k, v] of Object.entries(attrs)) input.setAttribute(k, v);
	if (form) {
		const owner = document.createElement('form');
		for (const [k, v] of Object.entries(form)) owner.setAttribute(k, v);
		owner.append(input);
		el.append(owner);
	} else el.append(input);
	document.body.append(el);
	return input;
}

function leave(): void {
	for (const el of document.querySelectorAll('ogygia-region')) el.remove();
}

afterEach(leave);

describe('form continuity keeps no secrets', () => {
	const typed_secrets: [string, Record<string, string>, Record<string, string>?][] = [
		['a password', { type: 'password' }],
		['a current-password field shown as text', { autocomplete: 'current-password' }],
		['a new-password field', { autocomplete: 'new-password' }],
		['a one-time code', { autocomplete: 'one-time-code', inputmode: 'numeric' }],
		['a card number', { autocomplete: 'cc-number' }],
		['a card security code', { autocomplete: 'CC-CSC' }],
		['a card expiry in a named section', { autocomplete: 'section-pay billing cc-exp' }],
		['a field the page marked autocomplete="off"', { autocomplete: 'off' }],
		['a field in a form marked autocomplete="off"', {}, { autocomplete: 'off' }],
		['a field in a form marked autocomplete="OFF"', {}, { autocomplete: 'OFF' }]
	];

	for (const [what, attrs, form] of typed_secrets)
		it(`${what} typed on a page is not saved: the same spot comes back blank`, () => {
			const typed = region('/s.js', attrs, form);
			typed.value = 'hunter2';
			snapshot_forms(document.body, `/secret ${what}`);
			leave();

			const again = region('/s.js', {}, form && {});
			arm_form_restore(`/secret ${what}`);

			expect(again.value).toBe('');
		});

	const secret_spots: [string, Record<string, string>][] = [
		['a password field', { type: 'password' }],
		['a one-time code', { autocomplete: 'one-time-code' }],
		['a hidden token', { type: 'hidden', value: 'csrf-token' }]
	];

	for (const [what, attrs] of secret_spots)
		it(`a value saved from a plain field is never put into ${what} that now stands in its place`, () => {
			const typed = region('/r.js');
			typed.value = 'plain text';
			snapshot_forms(document.body, `/spot ${what}`);
			leave();

			const again = region('/r.js', attrs);
			const before = again.value;
			arm_form_restore(`/spot ${what}`);

			expect(again.value).toBe(before);
		});

	it('a field marked data-ogygia-no-keep on the return page is not filled from an older visit', () => {
		const typed = region('/n.js');
		typed.value = 'kept before';
		snapshot_forms(document.body, '/no-keep later');
		leave();

		const again = region('/n.js', { 'data-ogygia-no-keep': '' });
		arm_form_restore('/no-keep later');

		expect(again.value).toBe('');
	});

	it('a plain field beside a password is still kept', () => {
		const el = document.createElement('ogygia-region');
		el.setAttribute('entry', '/m.js');
		el.setAttribute('endpoint', '/islands');
		el.setAttribute('data-hydrated', '');
		const user = document.createElement('input');
		user.autocomplete = 'username';
		const pass = document.createElement('input');
		pass.type = 'password';
		el.append(user, pass);
		document.body.append(el);
		user.value = 'ada';
		pass.value = 'hunter2';
		snapshot_forms(document.body, '/login');
		leave();

		const back = document.createElement('ogygia-region');
		back.setAttribute('entry', '/m.js');
		back.setAttribute('endpoint', '/islands');
		back.setAttribute('data-hydrated', '');
		const user2 = document.createElement('input');
		user2.autocomplete = 'username';
		const pass2 = document.createElement('input');
		pass2.type = 'password';
		back.append(user2, pass2);
		document.body.append(back);
		arm_form_restore('/login');

		expect(user2.value).toBe('ada');
		expect(pass2.value).toBe('');
	});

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

	it('a field in a form marked autocomplete="off" that holds a field named getAttribute is not saved', () => {
		const html = '<form autocomplete="Off"><input name="getAttribute"><input id="t"></form>';
		markup('/o.js', html).querySelector<HTMLInputElement>('#t')!.value = 'hunter2';
		snapshot_forms(document.body, '/off shadowed');
		leave();

		const again = markup('/o.js', html).querySelector<HTMLInputElement>('#t')!;
		arm_form_restore('/off shadowed');

		expect(again.value).toBe('');
	});

	it('a form with a field named getAttribute neither breaks the save nor loses the fields beside it', () => {
		const html = '<form><input name="getAttribute"><input id="t"></form>';
		markup('/g.js', html).querySelector<HTMLInputElement>('#t')!.value = 'kept';
		snapshot_forms(document.body, '/shadowed');
		leave();

		const again = markup('/g.js', html).querySelector<HTMLInputElement>('#t')!;
		arm_form_restore('/shadowed');

		expect(again.value).toBe('kept');
	});

	it("a field whose own autocomplete is not a valid value falls back to its form's off", () => {
		const html = '<form autocomplete="off"><input autocomplete="foo"></form>';
		markup('/v.js', html).querySelector('input')!.value = 'hunter2';
		snapshot_forms(document.body, '/invalid own');
		leave();

		const again = markup('/v.js', '<form><input></form>').querySelector('input')!;
		arm_form_restore('/invalid own');

		expect(again.value).toBe('');
	});

	it("in a form marked off, any own autocomplete but exactly on (even a valid name) takes the form's off", () => {
		const html = '<form autocomplete="off"><input autocomplete="shipping email"></form>';
		markup('/o.js', html).querySelector('input')!.value = 'ada@example.com';
		snapshot_forms(document.body, '/valid own');
		leave();

		const again = markup('/o.js', '<form><input></form>').querySelector('input')!;
		arm_form_restore('/valid own');

		expect(again.value).toBe('');
	});

	it('in a form marked off, a field whose own autocomplete is exactly on is kept', () => {
		const html = '<form autocomplete="off"><input autocomplete=" ON "></form>';
		markup('/on.js', html).querySelector('input')!.value = 'kept';
		snapshot_forms(document.body, '/own on');
		leave();

		const again = markup('/on.js', html).querySelector('input')!;
		arm_form_restore('/own on');

		expect(again.value).toBe('kept');
	});

	it('a field tied by form= to a form outside its region marked autocomplete="off" is not kept', () => {
		const owner = document.createElement('form');
		owner.id = 'outside-owner';
		owner.setAttribute('autocomplete', 'off');
		document.body.append(owner);
		try {
			markup('/f.js', '<input form="outside-owner">').querySelector('input')!.value = 'hunter2';
			snapshot_forms(document.body, '/form attr');
			leave();

			const again = markup('/f.js', '<input>').querySelector('input')!;
			arm_form_restore('/form attr');

			expect(again.value).toBe('');
		} finally {
			owner.remove();
		}
	});

	it('a textarea marked autocomplete="billing cc-number" is not kept', () => {
		markup('/t.js', '<textarea autocomplete="billing cc-number"></textarea>').querySelector(
			'textarea'
		)!.value = '4111 1111 1111 1111';
		snapshot_forms(document.body, '/textarea card');
		leave();

		const again = markup('/t.js', '<textarea></textarea>').querySelector('textarea')!;
		arm_form_restore('/textarea card');

		expect(again.value).toBe('');
	});
});
