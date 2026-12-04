const ASCII_UPPER = /[A-Z]/g;
const lower = (c: string): string => String.fromCharCode(c.charCodeAt(0) + 32);

/** Does `el`'s attribute `name` equal `value` (lowercase ASCII) without regard to ASCII case, as a
 *  selector's `i` case flag compares? Read through `Element.prototype.getAttribute`, so a form
 *  field named `getAttribute` does not shadow it, and with no selector case flag, which happy-dom
 *  ignores. */
export function attribute_is(el: Element, name: string, value: string): boolean {
	const own = Element.prototype.getAttribute.call(el, name);
	return own !== null && own.replace(ASCII_UPPER, lower) === value;
}
