import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { refused_after_body } from '../src/refuse.ts';

const KIT_RENDER = path.join(
	import.meta.dirname,
	'../node_modules/@sveltejs/kit/src/runtime/server/page/render.js'
);

it("a page carrying the streamed-load boot Kit's render writes is never kept", () => {
	const boot = /blocks\.push\('(const deferred = [^']*)'\)/.exec(readFileSync(KIT_RENDER, 'utf8'));
	expect(boot, "Kit's render no longer writes its deferred boot as postrender reads it").not.toBe(
		null
	);
	const page = `<html><body><script>${boot![1]}</script></body></html>`;
	expect(refused_after_body(page, 'document', 1 << 20)).toBe('stream_kit_unreplayable');
	expect(refused_after_body(page, 'answer', 1 << 20)).toBe('stream_kit_unreplayable');
	expect(refused_after_body('<html><body>plain</body></html>', 'document', 1 << 20)).toBe(null);
});

it('a remote answer that is not JSON is refused as a failed one', () => {
	expect(refused_after_body('<html>an error page</html>', 'remote', 1 << 20)).toBe('remote_error');
	expect(refused_after_body('{"type":"result","result":"1"}', 'remote', 1 << 20)).toBe(null);
});
