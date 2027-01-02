/**
 * `@ogygia/flags/internal/messages`: every code flags prints (flags spec §19), each with its page at
 * `https://ogygiajs.dev/e/<code>`. A code thrown in dev and said in production ("E dev / W prod") is
 * an error here, and production prints its line as a warning (`said`).
 *
 * @packageDocumentation
 * @internal
 */
import {
	define_messages,
	dev_or_prerender,
	prose,
	type MessagesOf
} from '@ogygia/core/internal/messages';

const NAME_INVALID_RULE_BY_PART: Readonly<Record<string, string>> = {
	name: 'a declared name is lowercase [a-z0-9@._/-], at most 96 characters, its namespace included',
	namespace: 'a namespace is lowercase [a-z0-9@._/-], at most 64 characters',
	'assignment name': 'an assignment name is [A-Za-z0-9_.:@/-], at most 96 characters',
	variant: 'a variant is [A-Za-z0-9_.:@/-], at most 64 characters',
	header:
		"the `header` option is an HTTP field name: letters, digits and !#$%&'*+.^_`|~-, at most 64 characters",
	weights: 'weights are finite and not negative, over at least one variant',
	variants: 'an experiment declares at least one variant',
	rollout: 'a rollout is a percent from 0 to 100',
	traffic: '`traffic` is a percent from 0 to 100',
	holdout: "a holdout's `pct` is a percent from 0 to 100"
};

/** The errors: `throw new OgygiaError(code, args)`. */
export const FLAGS_ERRORS = {
	flags_imported_in_browser: {
		text: (): string =>
			'flags: `@ogygia/flags` was imported in a browser bundle. Read flags on the server and return the values from a load.',
		details: (): string => prose`
			\`@ogygia/flags\` runs on the server only: its decisions read cookies, secrets and vendors no
			browser may see. A browser bundle imported it.

			Read the members in a server load (\`await flags.read(event, { hero })\`) and return the values:
			they are plain, frozen data.
		`
	},
	flags_catalog_unreadable: {
		text: (a: { file: string; which: 'catalog' | 'inventory'; reason: string }): string =>
			a.which === 'catalog'
				? `flags: the committed catalog snapshot ${a.file} could not be read or is not valid JSON (${a.reason}). Fix it, or write it again from \`await flags.catalog()\`.`
				: `flags: the inventory ${a.file} could not be read or is not valid JSON (${a.reason}). Delete it: the flags plugin writes it again at the next dev server or build.`,
		details: (): string => prose`
			flags reads two JSON files beside your app. The dev server reads \`flags.catalog.json\`, the
			catalog snapshot you commit at the app's root, to check the split against it. \`flagInventory()\`
			reads \`node_modules/.ogygia/flags-inventory.json\`, which the flags plugin writes. One of them
			could not be read or is not valid JSON, often from a merge conflict or a write cut short.

			The message quotes the reason: a file system error (such as a directory at that path, or no
			permission to read it) or JSON's own parse error. For the catalog snapshot, fix the file, or
			write it again from \`await flags.catalog()\`.
			For the inventory, delete the file: the flags plugin writes it again at the next dev server or
			build.
		`
	},
	flags_id_invalid: {
		text: (a: { id: string }): string =>
			`flags: the instance id ${JSON.stringify(a.id)} is not a short lowercase id ([a-z0-9-], at most 32 characters).`,
		details: (): string => prose`
			Every instance has an \`id\`: its varies are \`flag@<id>:<name>\`, so two instances never claim one
			vary. It is required, made of \`a-z\`, \`0-9\` and \`-\`, at most 32 characters.

			Give \`defineFlags({ id })\` a short lowercase id, such as \`main\`.
		`
	},
	flags_secret_missing: {
		text: (a: { adapter: string }): string =>
			`flags: \`${a.adapter}()\` got no defined secret. Set the environment variable it reads.`,
		details: (): string => prose`
			\`stored()\` signs \`og-a\` and \`overrides()\` signs its cookie and QA links: each needs a secret.
			A secret list may hold \`undefined\` entries (an unset environment variable); they are dropped,
			and with none left there is nothing to sign with.

			Set the environment variable the secret comes from.
		`
	},
	flags_read_while_prerendering: {
		text: (a: { where: string }): string =>
			`flags: a flag is read while prerendering (${a.where}). A prerendered page would bake nobody's variant.`,
		details: (): string => prose`
			A prerendered page is built once, for nobody: a flag read there would give every visitor the
			variant of the build. The build says it for a read it sees in prerendered code; the server says
			it for one it reaches at run time.

			Read the flag at request time (a server load of a page that is not prerendered), or in a server
			island.
		`
	},
	flags_not_wired: {
		text: (a: { id: string }): string =>
			`flags: the instance "${a.id}" is read, but no handle has wired it. Either \`flags.owner\` is missing from \`ogygia.handle({ vary: { owners } })\`, or the read ran before \`ogygia.handle()\` did (a handle earlier in \`sequence()\`).`,
		details: (): string => prose`
			An instance is a vary owner: core asks it to recompute its varies, to persist \`og-a\` at the answer
			and to count views. It is wired by listing \`flags.owner\` in \`ogygia.handle({ vary: { owners } })\`,
			when that handle first runs. So this has two causes: no handle lists the owner, or the read ran
			before \`ogygia.handle()\` did, in a handle earlier in \`sequence()\`. The second shows on the first
			request of a server process only, since the instance stays wired after it.

			Dev throws at every such read. Production says it once per instance and answers each flag from its
			own declaration, with no identity.

			Add the instance's \`owner\` to the handle in \`hooks.server.ts\`, and read flags in handles that
			come after ogygia's.
		`
	},
	flags_name_taken: {
		text: (a: { name: string; id: string }): string =>
			`flags: "${a.name}" is declared twice on the instance "${a.id}".`,
		details: (): string => prose`
			A name is one vary (\`flag@<id>:<name>\`), so one instance declares it once, whichever namespace
			led there.

			Rename one of them, or declare one under a namespace (\`flags.namespace('@x/checkout')\`).
		`
	},
	flags_adapter_name_taken: {
		text: (a: { name: string }): string =>
			`flags: two adapters of one instance are named "${a.name}".`,
		details: (): string => prose`
			Tests, metrics and every decision's trail name adapters, so a name is unique in its instance.

			Name them apart (\`defineAdapter({ name })\`).
		`
	},
	flags_adapter_read_request: {
		text: (a: { adapter: string; read: string }): string =>
			`flags: the adapter "${a.adapter}" says \`request: false\` but reads the request (${a.read}).`,
		details: (): string => prose`
			An adapter with \`decide: { request: false }\` says its answers are the same for every visitor.
			A flag that only such adapters decide doesn't make a page private, so every cache can keep the
			page once for everyone. That only holds if the adapter never looks at the request: no
			\`io.cookie\`, \`io.event\`, \`ctx.event\`, \`ctx.url\` or \`ctx.identity\`, no \`when\`, and
			\`needs: 'none'\`.

			A read throws on the dev server, so the adapter gives no answer and the flag goes on down the
			order. In production it's said once per adapter, the read answers, and the decision counts as
			per visitor, so the page is private. A \`when\` or a \`needs\` other than \`'none'\` throws
			when the instance is defined.

			Take the read out, or drop \`request: false\`.
		`
	},
	flags_layer_overlap: {
		text: (a: { layer: string; name: string; with: string }): string =>
			`flags: "${a.name}" takes lanes of layer "${a.layer}" that "${a.with}" holds.`,
		details: (): string => prose`
			A layer makes its members mutually exclusive: a lane belongs to at most one member. Two members
			of one layer declared overlapping lanes, or two layers have one name.

			Move the new member into a free range (\`layer.free()\`), or name the layer apart.
		`
	},
	flags_identity_mixed: {
		text: (a: { layer: string; name: string }): string =>
			`flags: "${a.name}" buckets on another identity than its layer "${a.layer}".`,
		details: (): string => prose`
			A layer draws its lanes on one identity (\`'browser'\` or \`'user'\`), and its members take it. A
			member that names another would draw its lane on a key the layer does not.

			Declare the layer with the member's identity (\`flags.layer(name, { identity: 'user' })\`), or
			leave the member's \`identity\` out.
		`
	},
	flags_lanes_invalid: {
		text: (a: { name: string; lanes: string; of: number }): string =>
			`flags: "${a.name}" declares lanes ${a.lanes}, which is empty or outside [0, ${a.of}).`,
		details: (): string => prose`
			A layer member's \`lanes: [from, to)\` is a non-empty range of whole lanes inside the layer's
			\`[0, lanes)\`.

			Fix the range.
		`
	},
	flags_schedule_invalid: {
		text: (a: { name: string }): string =>
			`flags: "${a.name}" has a schedule with an unparsable time, or a start that is not before its end.`,
		details: (): string => prose`
			A schedule's \`start\` and \`end\` are ISO 8601 times with an offset (\`2027-01-05T09:00Z\`) or epoch
			milliseconds, and \`start\` comes before \`end\`.

			Write each time as an ISO time with an offset.
		`
	},
	flags_catalog_in_declaration: {
		text: (a: { modules: string }): string =>
			`flags: \`catalog()\` was awaited inside a declaring module's own evaluation; still evaluating: ${a.modules}.`,
		details: (): string => prose`
			\`catalog()\` waits for every module that declares members to have run. Called at the top level of
			one of those modules, directly or through a helper, it would wait on itself: it throws instead,
			naming the modules still evaluating (its top level waits on \`catalog()\`, or on something that
			never settles).

			Call \`catalog()\` from a request or a function, not at a declaring module's top level.
		`
	},
	flags_member_unbuilt: {
		text: (a: { name: string }): string =>
			`flags: "${a.name}" is declared in a module the members analysis did not find.`,
		details: (): string => prose`
			The flags Vite plugin finds every module that declares members, so the catalog is complete from
			the first request. A member declared somewhere it cannot see (inside a function called later) is
			missing from that catalog until its module runs.

			Declare members at a module's top level.
		`
	},
	flags_name_invalid: {
		text: (a: { what: string; value: string }): string =>
			`flags: the ${a.what} ${JSON.stringify(a.value)} is invalid: ${NAME_INVALID_RULE_BY_PART[a.what] ?? 'see the page for each rule'}.`,
		details: (): string => prose`
			Each value an instance writes into \`og-a\`, \`og-vary\`, query strings or a response header has a rule:

			- a declared name is lowercase \`[a-z0-9@._/-]\`, at most 96 characters, its namespace included;
			- a namespace is lowercase \`[a-z0-9@._/-]\`, at most 64 characters;
			- an assignment name is \`[A-Za-z0-9_.:@/-]\`, at most 96 characters (the \`og-a\` entry charset);
			- a variant is \`[A-Za-z0-9_.:@/-]\`, at most 64 characters;
			- the \`header\` option is an HTTP field name (an RFC 9110 token), at most 64 characters;
			- weights are finite and not negative, over at least one variant;
			- a rollout, \`traffic\` or a holdout's \`pct\` is a percent from 0 to 100.

			Change the value to follow its rule.
		`
	},
	flags_assign_conflict: {
		text: (a: { name: string }): string =>
			`flags: two different assignments named "${a.name}" are read in one request, or the name is a declared flag's.`,
		details: (): string => prose`
			An assignment is one vary by name. Two read in one request are one assignment when their
			variants (ids and weights, in order), \`sticky\` and \`revision\` are equal; the first decides.
			A name equal to a declared flag's is refused in every mode.

			Give each assignment spec one name.
		`
	},
	flags_assign_invalid: {
		text: (a: { name: string; why: string }): string =>
			`flags: the assignment "${a.name}" is invalid: ${a.why}.`,
		details: (): string => prose`
			An assignment needs at least one variant, weights that are not negative, and distinct ids.

			Fix the spec.
		`
	},
	flags_record_cookie_unowned: {
		text: (a: { adapter: string; cookie: string }): string =>
			`flags: the adapter "${a.adapter}" set the cookie "${a.cookie}", which is not in its \`cookies\`.`,
		details: (): string => prose`
			An adapter's \`record\` writes only cookies the adapter owns. The instance keeps those cookies as
			its own state, so a page store doesn't treat them as credentials, and reading one doesn't make a
			page per visitor.

			List the cookie in the adapter's \`cookies\`.
		`
	}
};

/** The warnings: `warn(code, args, ...rest)`. */
export const FLAGS_WARNINGS = {
	flags_read_after_end: {
		text: (a: { id: string }): string =>
			`flags: a read on the instance "${a.id}" came after its request ended; it answered from what the request had already decided, or from the flag's declaration.`,
		details: (): string => prose`
			Flags decide for one request at a time. A read after the request ended (a promise nobody awaited
			inside the request) can't change the page's cache key or save a sticky assignment.

			Await every read inside the request.
		`
	},
	flags_schedule_in_rule: {
		text: (a: { name: string }): string =>
			`flags: the rule of "${a.name}" answers differently at another instant; a rule that reads the clock is not a schedule.`,
		details: (): string => prose`
			Core cannot know when a rule that reads the clock changes, so its pages can be served past that
			moment. On the dev server, each decision a member's \`rule\`, \`target\` or \`eligible\` made is
			made again with the context's \`now\` far in the past and far in the future; an answer that
			differs is said once per member.

			Declare a \`schedule\`.
		`
	},
	flags_split_moved: {
		text: (a: { flag: string; change: string }): string =>
			`flags: "${a.flag}" moves assigned visitors (${a.change}) under the same revision.`,
		details: (): string => prose`
			Only raising the last-declared treatment, any treatment of a two-variant flag, or \`traffic\`
			leaves every assigned visitor where they are. Any other change to weights, lanes, a hash-kept
			member's traffic, a start, or a holdout in scope moves them between arms. \`checkSplit\` returns
			it in your test, and the dev server says it when it starts, against \`flags.catalog.json\` at
			the app's root.

			Raise the member's \`revision\`, or ramp the last treatment.
		`
	},
	flags_trait_unprovided: {
		text: (a: { adapter: string; key: string }): string =>
			`flags: the context adapter "${a.adapter}" returned the trait "${a.key}", which is not in its \`provides\`.`,
		details: (): string => prose`
			A context adapter fills the traits it lists in \`provides\`; others are dropped.

			Add the key to \`provides\`.
		`
	},
	flags_change_unknown: {
		text: (a: { adapter: string; name: string }): string =>
			`flags: the adapter "${a.adapter}" reported a change to "${a.name}", which this instance never declared.`,
		details: (): string => prose`
			A \`changes\` stream names flags whose answers may have changed. A name outside the instance's
			catalog is ignored.

			Compare the vendor's flag key with the declaration.
		`
	},
	flags_sample_ratio: {
		text: (a: { flag: string; revision: number; counts: string; expected: string }): string =>
			`flags: the exposures of "${a.flag}" (revision ${a.revision}) are off its weights: ${a.counts}, expected ${a.expected}.`,
		details: (): string => prose`
			A chi-square test of the assignments' exposures against the declared weights failed at the
			configured \`p\`. It's the cheapest way to catch a wrong cache key, a request that waits on
			another visitor's render and gets that visitor's copy, an edge that ignores a vary, or a
			sink that drops one arm's events. Flags only reports it and changes nothing.

			Look for a wrong cache key, a dropped arm or a biased sink.
		`
	},
	flags_catalog_drift: {
		text: (a: { adapter: string; flag: string; kind: string }): string =>
			`flags: the declarations and the catalog of "${a.adapter}" disagree on "${a.flag}" (${a.kind}).`,
		details: (): string => prose`
			\`checkCatalogs(flags)\` compares the instance's catalog with each \`catalog\` adapter's list. An
			adapter that fails counts as drift too.

			Fix the named flag, variant or missing side.
		`
	},
	flags_holdout_ignored: {
		text: (a: { adapter: string; flag: string }): string =>
			`flags: the adapter "${a.adapter}" answered a treatment of "${a.flag}" to a held-out visitor.`,
		details: (): string => prose`
			Each query says whether its visitor is held out (\`Query.holdout\`); a vendor should answer
			control, or nothing. This one answered a treatment, and the decision says \`by: 'adapter'\`.

			Check the vendor's holdout targeting.
		`
	},
	flags_metric_untracked: {
		text: (a: { metric: string }): string =>
			`flags: the declared metric "${a.metric}" was named by no \`track\` call this dev session.`,
		details: (): string => prose`
			An experiment's \`metrics\` are names an analysis binds to \`flags.track(event, name)\` calls. One
			that no call names measures nothing.

			Check the goal's name.
		`
	},
	flags_metrics_failed: {
		text: (): string => 'flags: the `metrics` sink threw. The error follows.',
		details: (): string => prose`
			\`defineFlags({ metrics })\` is called synchronously; a throw is caught so a request never fails
			over a metric. Said once.

			Fix the sink.
		`
	},
	flags_qa_link_invalid: {
		text: (): string =>
			'flags: an override cookie or QA link has a bad signature or is past its time.',
		details: (): string => prose`
			QA links and the \`og-exp\` cookie are signed with the overrides secret and expire. A link past its
			time, or signed with a secret no longer listed, is ignored.

			Make a new link.
		`
	},
	flags_adapter_failed: {
		text: (a: { adapter: string }): string =>
			`flags: the adapter "${a.adapter}" threw, rejected or answered an error; its queries go on down the order. The error follows.`,
		details: (): string => prose`
			An adapter that fails gives no answer, so the next adapter, the stored entry or the flag's own
			declaration decides. Said once per run of failures. A \`local\` decider that returns a promise is this code too (dev throws).

			The error follows the message.
		`
	},
	flags_adapter_timeout: {
		text: (a: { adapter: string; ms: number }): string =>
			`flags: the adapter "${a.adapter}" did not answer within ${a.ms} ms; its queries go on down the order.`,
		details: (): string => prose`
			A remote decider answers within its \`timeout\` or not at all; a late answer is dropped.

			Raise the timeout, or fix the vendor.
		`
	},
	flags_budget_spent: {
		text: (a: { adapters: string }): string =>
			`flags: the request's adapter budget is spent; skipped for the rest of the request: ${a.adapters}.`,
		details: (): string => prose`
			\`budget\` bounds what adapters with I/O add to a request. Past it every remote adapter is skipped;
			\`stored\`, \`overrides\` and \`carried\` still answer, so a slow vendor never re-buckets a stored
			visitor.
		`
	},
	flags_adapter_unknown_variant: {
		text: (a: { adapter: string; flag: string; variant: string }): string =>
			`flags: the adapter "${a.adapter}" answered "${a.variant}" for "${a.flag}", which it does not declare.`,
		details: (): string => prose`
			An answer outside the member's variants counts as no answer, and the next adapter in the order is
			asked.

			Check the vendor's configuration.
		`
	},
	flags_trait_invalid: {
		text: (a: { key: string }): string =>
			`flags: the trait "${a.key}" failed its schema and is absent.`,
		details: (): string => prose`
			A trait is a schema; a value that fails it is left out of \`traits\`.

			Compare the adapter (or the request header or cookie) with the schema.
		`
	},
	flags_value_invalid: {
		text: (a: { flag: string }): string =>
			`flags: a payload of "${a.flag}" failed its \`value\` schema; the fallback is used.`,
		details: (): string => prose`
			A member declared with \`value\` reads its payload through the schema; a payload that fails it
			reads the \`fallback\`.

			Check the vendor's payload.
		`
	},
	flags_cookie_full: {
		text: (a: { entries: number; bytes: number }): string =>
			`flags: \`og-a\` is past its bounds (${a.entries} entries, ${a.bytes} bytes) after the age-out; the oldest entries drop.`,
		details: (): string => prose`
			\`og-a\` holds at most \`maxEntries\` entries and \`maxBytes\` bytes. Past either, the oldest stamp
			drops first (never the entry decided in this request). Said once per process.

			Keep fewer sticky names (\`keep: 'hash'\` where the split allows it), or raise \`maxBytes\`.
		`
	},
	flags_cookie_forged: {
		text: (a: { parses: boolean }): string =>
			a.parses
				? 'flags: `og-a` parses but no listed secret verifies it; another app on this host may write it. It is ignored.'
				: 'flags: `og-a` has a bad signature and is ignored.',
		details: (): string => prose`
			A cookie no listed secret signed is ignored whole and rewritten at the next record. When it
			parses but verifies under no secret, a rotation left the old secret out, or another app on this
			host writes a cookie of the same name. Said at most once a minute.

			List the old secret when rotating; share the secret or rename the cookie across apps on one
			host.
		`
	},
	flags_memo_full: {
		text: (): string =>
			'flags: more than 4096 decisions in one request; the oldest are decided again.',
		details: (): string => prose`
			A request keeps at most 4096 decisions. Past it, the oldest is decided again when read.

			Look for a loop of assignment names.
		`
	},
	flags_exposure_failed: {
		text: (a: { adapter: string }): string =>
			`flags: some events for "${a.adapter}" may have been dropped. The error follows.`,
		details: (): string => prose`
			Exposures and conversions go to every \`track\` adapter in batches, retried by \`FLAGS_SEND\` with
			the same idempotency key. A named adapter means a batch to it ran out of tries or time, and its
			events were dropped. \`(viewed)\` means making or handing over a request's exposures threw, and
			\`(track)\` the same for a \`flags.track\` conversion: an event a sink already took is still sent,
			and the rest are dropped without a retry. Said once per run of failures.

			Check the sink.
		`
	}
};

/** The build's own tables: the build prints the runtime's codes (one namespace). */
export const FLAGS_BUILD_ERRORS = {};
/** The build's own warnings. */
export const FLAGS_BUILD_WARNINGS = {};

type Own = MessagesOf<typeof FLAGS_ERRORS, typeof FLAGS_WARNINGS>;
const own: Own = /* @__PURE__ */ define_messages(FLAGS_ERRORS, FLAGS_WARNINGS, dev_or_prerender);
/** `throw new OgygiaError(code, args)`. */
export const OgygiaError: Own['OgygiaError'] = own.OgygiaError;
/** `warn(code, args, ...rest)` logs. */
export const warn: Own['warn'] = own.warn;
/** A code's line as a string. */
export const line: Own['line'] = own.line;
