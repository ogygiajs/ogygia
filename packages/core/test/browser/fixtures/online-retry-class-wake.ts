import { __register_transportable, wire } from '../../../src/live-transport.ts';

export class Stamp {
	static [wire] = {
		encode: (s: Stamp) => s.label,
		decode: (label: string) => new Stamp(label)
	};
	readonly label: string;
	constructor(label: string) {
		this.label = label;
	}
}

__register_transportable('test/online-retry-class-wake#Stamp', Stamp);
