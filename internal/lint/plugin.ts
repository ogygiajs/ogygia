/**
 * The repo's own lint rules (an oxlint JS plugin, `.oxlintrc.json` → `jsPlugins`). Each rule lives
 * in its own file under `./rules/`, named after it; helpers they share are in `./rules/shared.ts`.
 */

import { compiler_boundary } from './rules/compiler-boundary.ts';
import { console_has_code } from './rules/console-has-code.ts';
import { dispose_by_close } from './rules/dispose-by-close.ts';
import { dollar_members } from './rules/dollar-members.ts';
import { downloads_heard } from './rules/downloads-heard.ts';
import { fake_timers_whole } from './rules/fake-timers-whole.ts';
import { html_sink } from './rules/html-sink.ts';
import { markup_from_vocabulary } from './rules/markup-from-vocabulary.ts';
import { naming } from './rules/naming.ts';
import { no_built_code_digest } from './rules/no-built-code-digest.ts';
import { no_hand_generation } from './rules/no-hand-generation.ts';
import { no_import_side_effects } from './rules/no-import-side-effects.ts';
import { no_macro_in_svelte } from './rules/no-macro-in-svelte.ts';
import { no_promise_cache } from './rules/no-promise-cache.ts';
import { no_silent_failures } from './rules/no-silent-failures.ts';
import { no_string_concat } from './rules/no-string-concat.ts';
import { no_wall_clock_budget } from './rules/no-wall-clock-budget.ts';
import { one_hash } from './rules/one-hash.ts';
import { one_message_link } from './rules/one-message-link.ts';
import { one_markup_walk } from './rules/one-markup-walk.ts';
import { one_signed_hop } from './rules/one-signed-hop.ts';
import { owned_effects } from './rules/owned-effects.ts';
import { ports } from './rules/ports.ts';
import { prefer_class_for_state } from './rules/prefer-class-for-state.ts';
import { prefer_dedent } from './rules/prefer-dedent.ts';
import { readonly_tables } from './rules/readonly-tables.ts';
import { render_context } from './rules/render-context.ts';
import { runes_as_fields } from './rules/runes-as-fields.ts';
import { stale_whole } from './rules/stale-whole.ts';
import { structured_comments } from './rules/structured-comments.ts';
import { tests_read_source } from './rules/tests-read-source.ts';

export default {
	meta: { name: 'ogygia' },
	rules: {
		'html-sink': html_sink,
		naming,
		'readonly-tables': readonly_tables,
		'one-markup-walk': one_markup_walk,
		'markup-from-vocabulary': markup_from_vocabulary,
		'one-hash': one_hash,
		'one-message-link': one_message_link,
		'no-import-side-effects': no_import_side_effects,
		'no-macro-in-svelte': no_macro_in_svelte,
		'no-promise-cache': no_promise_cache,
		'owned-effects': owned_effects,
		'no-silent-failures': no_silent_failures,
		'stale-whole': stale_whole,
		'no-string-concat': no_string_concat,
		'prefer-dedent': prefer_dedent,
		'structured-comments': structured_comments,
		'compiler-boundary': compiler_boundary,
		'dispose-by-close': dispose_by_close,
		'tests-read-source': tests_read_source,
		'fake-timers-whole': fake_timers_whole,
		'no-wall-clock-budget': no_wall_clock_budget,
		'downloads-heard': downloads_heard,
		'dollar-members': dollar_members,
		'one-signed-hop': one_signed_hop,
		'prefer-class-for-state': prefer_class_for_state,
		'console-has-code': console_has_code,
		'no-built-code-digest': no_built_code_digest,
		'no-hand-generation': no_hand_generation,
		'render-context': render_context,
		'runes-as-fields': runes_as_fields,
		ports
	}
};
