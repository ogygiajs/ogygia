// hooks.js of the second build (kit3.spec.ts copies it over src/hooks.js): the app's transport, which
// the runtime imports itself, reads the dynamic var as its module runs.
import { PUBLIC_REGION_NAME } from '$app/env/public';
import { Point } from '#lib/point.js';

if (typeof window !== 'undefined') window.__transport_env = `top: ${PUBLIC_REGION_NAME}`;

export const transport = {
	Point: {
		encode: (v) => v instanceof Point && [v.x, v.y],
		decode: ([x, y]) => new Point(x, y)
	}
};
