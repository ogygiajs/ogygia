/**
 * Two experiments on the home page, in one layer: a visitor is in at most one of them. Ten
 * percent of visitors are held out of every experiment of the instance, so their pages measure
 * the site without any test.
 */
import { defineFlags } from '@ogygia/flags';
import { sink } from './exposures';

export const flags = defineFlags({
	id: 'lab',
	holdout: { pct: 10 },
	adapters: [sink]
});

/** The home page's layer: 100 lanes, each visitor in one of them. */
export const home = flags.layer('home', { lanes: 100 });

export const hero = home.experiment('hero', {
	variants: { control: 50, bold: 50 },
	lanes: [0, 50],
	metrics: ['signup'],
	description: 'Hero copy test'
});

export const promo = home.experiment('promo-strip', {
	variants: { none: 50, strip: 50 },
	lanes: [50, 80],
	// half of the visitors in its lanes enter; the rest read its control
	traffic: 50,
	metrics: ['signup'],
	guardrails: ['bounce']
});
