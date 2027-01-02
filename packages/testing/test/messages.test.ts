// `testing_api_absent` names what puts the testing API in a page: `testing()`, or devtools' dock.
import { expect, it } from 'vitest';
import { TESTING_ERRORS } from '../src/messages.ts';

const { text, details } = TESTING_ERRORS.testing_api_absent;

it('testing_api_absent tells the app to list testing(), or devtools() with its dock on', () => {
	for (const said of [text(), details()]) {
		expect(said).toContain('`testing()`');
		expect(said).toContain('@ogygia/testing/vite');
		expect(said).toContain('dock');
	}
	expect(text()).toContain('plugins: [ogygia(), testing(), sveltekit()]');
});

it('testing_api_absent does not ask for a csr = false page: the dev server answers on any page', () => {
	for (const said of [text(), details()]) expect(said).not.toMatch(/csr\s*=\s*false/);
});
