// The Worker the zone runs in front of origin: the edge half of the page store. It holds no
// secret; the zone's Authenticated Origin Pulls prove it to origin. `scripts/edge-local.ts` runs it
// on this machine, where the zone's origin hostname is `localhost`.
import { cloudflare } from '@ogygia/postrender/edge/cloudflare';

// No pure programs: no page here reads a vary the edge computes itself.
export default cloudflare({ origin: 'https://localhost', programs: {}, header: true });
