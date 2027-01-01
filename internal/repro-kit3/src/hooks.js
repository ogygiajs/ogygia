// A custom type the app teaches Kit: Kit 3 encodes remote ARGUMENTS with it from a module only its
// client boot fills — so on a csr=false page ogygia must fill it (the PointSum island). ogygia's own
// codec carries a region a remote call returns (/env-later).
import * as ogygia from 'ogygia';
import { Point } from '#lib/point.js';

export const transport = {
	...ogygia.transport,
	Point: {
		encode: (v) => v instanceof Point && [v.x, v.y],
		decode: ([x, y]) => new Point(x, y)
	}
};
