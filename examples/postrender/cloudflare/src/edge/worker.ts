// The Worker on the zone's route: the page store's edge half. It holds no secret; the zone's
// Authenticated Origin Pulls prove it to origin. `origin` is the proxied origin hostname (the
// emulator's zone guards `localhost`).
import { cloudflare } from '@ogygia/postrender/edge/cloudflare';

export default cloudflare({ origin: 'https://localhost', programs: {} });
