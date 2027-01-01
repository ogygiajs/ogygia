import { error } from '@sveltejs/kit';

const POLICIES: Readonly<Record<string, string>> = {
	self: "style-src 'self'",
	hash: "style-src 'self' 'sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='",
	nonce: "style-src 'nonce-c3R5bGU'",
	'unsafe-inline': "style-src 'self' 'unsafe-inline'"
};

export const load = ({ params, setHeaders }) => {
	const policy = POLICIES[params.policy];
	if (!policy) error(404, 'no such policy');
	setHeaders({ 'content-security-policy': policy });
	return {};
};
