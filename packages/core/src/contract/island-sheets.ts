/**
 * The export the build adds to an island file when its load preloads stylesheets: the CSS files of
 * its chunks and of everything they import, dynamic imports included, each relative to the island
 * file (`export const __og_css = ['./assets/x.css']`). A bundler's preloader puts these in the head
 * as the file loads, and nothing else marks them; the runtime (runtime/region-sheets.ts) claims the
 * head links with exactly these URLs for the regions that run the file (#3068).
 */
export const ISLAND_SHEETS_EXPORT = '__og_css';
