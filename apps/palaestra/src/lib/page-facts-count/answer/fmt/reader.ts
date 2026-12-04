import { page } from '$app/state';

/** The page's locale, read from `page.data`. */
export const localeOf = (): string => (page.data.locale as string | undefined) ?? 'no page data';
