import { beforeEach, expect, test } from 'vitest';
import { keep_slots } from '../../src/runtime/slot-keep.ts';
import { install_rules, note_mount, note_unmount, runtime_rules } from '../../src/runtime/rules.ts';

install_rules(false);

beforeEach(() => {
	document.body.innerHTML = '';
});

function region_of(live: string): HTMLElement {
	const el = document.createElement('ogygia-region');
	el.innerHTML = live;
	document.body.append(el);
	return el;
}

const slot_rule = () =>
	runtime_rules
		.broken()
		.filter((b) => b.code === 'rule_slot_markup_kept')
		.map((b) => b.detail);

test('an island that mounted inside a slot before the slot kept its markup breaks the rule (#2526)', () => {
	const host = region_of(
		'<ogygia-slot data-og-slot="late"><ogygia-region entry="/inner"><p>x</p></ogygia-region></ogygia-slot>'
	);
	const inner = host.querySelector('ogygia-region')!;
	note_mount(inner);
	keep_slots(host);
	try {
		expect(slot_rule()).toEqual(['/inner mounted inside slot late before it kept its markup']);
	} finally {
		note_unmount(inner);
	}
});
