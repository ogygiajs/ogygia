/**
 * Whether `link` is a parked stylesheet: the disabled stand-in the server leaves for a sheet it put
 * inline in the page's own `<style>`. It never loads and styles nothing, so it is not the sheet it
 * names (test/browser/nav-parked-sheet.test.ts). A link the app disabled keeps its own media, and is
 * the app's sheet still.
 */
export function parked_sheet(link: Element): boolean {
	return link.hasAttribute('disabled') && link.getAttribute('media') === '(max-width: 0)';
}
