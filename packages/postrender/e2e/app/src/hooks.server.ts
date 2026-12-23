import * as ogygia from 'ogygia/server';
import { store } from '$lib/server/postrender';

export const handle = ogygia.handle({
	// whoever the `name` cookie names; a page that reads the visitor is that visitor's alone
	visitor: (event) => {
		const name = event.cookies.get('name');
		return name ? { sub: name } : {};
	},
	postrender: store
});
