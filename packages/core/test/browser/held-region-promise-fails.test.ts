import PromiseRegionAwait from '../../src/PromiseRegionAwait.svelte';
import PlainAwait from './fixtures/PlainAwait.svelte';
import { held_promise_failure_suite } from './_held-promise-fails.ts';

held_promise_failure_suite(PromiseRegionAwait, PlainAwait);
