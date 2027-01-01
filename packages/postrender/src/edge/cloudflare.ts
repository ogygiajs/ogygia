/**
 * `@ogygia/postrender/edge/cloudflare` (§8.1): the Worker's half. The app's worker:
 *
 * ```ts
 * import { cloudflare } from '@ogygia/postrender/edge/cloudflare';
 * import { decidePure, readEntry } from '@ogygia/flags/pure';
 * export default cloudflare({ origin: 'https://origin.example.com', programs: { flags: decidePure },
 *   entries: { 'og-a': readEntry }, strip: ['utm_*'], esi: true, endpoint: '/__ogygia__' });
 * ```
 *
 * @packageDocumentation
 */
export { cloudflare, type CloudflareEdgeOptions, type WaitUntil } from './cloudflare-half.ts';
