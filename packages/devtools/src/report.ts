/**
 * `@ogygia/devtools/report` — the profiler's reports outside the profiler: profile a page of a
 * running app (`profilePage`) and read the report as an agent does (`profileDigest`); open an
 * exported `.ogp` and build its JSON report; the plain fix sum of an older report.
 */
export { is_ogp, ogp_decode } from './profiler/crypto.ts';
export { report_json, is_dump } from './profiler/report.ts';
export { fix_impact } from './profiler/patterns.ts';
export type { Forecast } from './profiler/forecast.ts';
export { profileDigest, type ProfileReport } from './profiler/digest.ts';
export { profilePage } from './profiler/profile-page.ts';
