// The EdgeWorker (its bundle's main.js): the page store's edge half. It keys the property cache on
// `PMUSER_OG_KEY`, reads nodes by cached sub-requests under the app's endpoint, and holds no
// secret; mTLS Edge Server to Origin proves it to origin.
import { akamai } from '@ogygia/postrender/edge/akamai';

export const { onClientRequest, onClientResponse } = akamai({
	tier: 'dynamic',
	endpoint: '/__ogygia__',
	programs: {}
});
