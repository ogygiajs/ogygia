export const load = ({ cookies }) => ({ locale: cookies.get('pfc_locale') ?? 'en' });
