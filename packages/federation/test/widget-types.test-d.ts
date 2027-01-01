/* Type-level guard: a widget made with core's `region()` is a `Widget`, as its doc says.
 * tsc-only (no runtime). */
import { region } from '@ogygia/core';
import type { Component } from 'svelte';
import type { Widget, WidgetDef } from '../src/types.ts';

const C = (() => {}) as unknown as Component<{ org: string }>;

const widgets = (_table: Record<string, WidgetDef>): void => {};

const kpis: Widget = (props) => region(C, { org: props.org ?? 'example' });
widgets({ kpis, declared: { props: ['org'], make: kpis } });
