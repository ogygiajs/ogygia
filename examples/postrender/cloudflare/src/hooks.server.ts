import * as ogygia from 'ogygia/server';
import { store } from '$lib/server/postrender';

export const handle = ogygia.handle({
	// the signed-in visitor; a page that reads it is that visitor's alone
	visitor: (event) => {
		const session = event.cookies.get('session');
		return session ? { sub: session } : {};
	},
	postrender: store
});
