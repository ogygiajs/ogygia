export const load = ({ setHeaders }) => {
	setHeaders({ 'content-security-policy': "style-src 'self'" });
	return {};
};
