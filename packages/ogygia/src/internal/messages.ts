/**
 * `ogygia/internal/messages`: the `ogygia` command's messages, for the docs' `ogygiajs.dev/e` pages
 * and for the 0.18 `ogygia` bin, which only says the command is gone.
 *
 * @packageDocumentation
 * @internal
 */
import { define_messages, prose, type MessagesOf } from '@ogygia/core/internal/messages';

const SKILL_COPY =
	'mkdir -p .claude/skills/ogygia && cp node_modules/ogygia/skill/SKILL.md .claude/skills/ogygia/';

/** The errors: `line(code, args)`. */
export const OGYGIA_ERRORS = {
	command_removed: {
		text: (a: { command?: string }): string => prose`
			\`ogygia${a.command ? ` ${a.command}` : ''}\` was removed in 0.18. Your agent does what the
			command did, from the ogygia skill. Install \`ogygia\` in the app first (the skill ships in
			it), then give the agent the skill once:
			${SKILL_COPY}
		`,
		details: (): string => prose`
			ogygia 0.18 has no command line and no MCP server. \`@ogygia/cli\` stopped at 0.17, and the
			\`ogygia\` command only prints this message.

			\`init\` and \`site init\` are now sections of the ogygia skill: "Wire ogygia into an app"
			and "Scaffold a docs site". Each names every file and every edit, so an agent makes the same
			changes the command made. The \`ogygia\` package ships the skill at
			\`node_modules/ogygia/skill/SKILL.md\`. Copy it to \`.claude/skills/ogygia/SKILL.md\`, or
			give it to your agent the way it reads skills.

			\`keys\` and \`fragments\` are now a short Node script: the federation guide
			(https://ogygiajs.dev/docs/federation/guide) shows how to mint keys and write widget stubs.

			\`mcp\`, \`perf\` and \`bisect\` were removed. Take the \`ogygia\` entry out of your
			\`.mcp.json\`.
		`,
		until: '0.19'
	},
	cli_transform_failed: {
		text: (a: { error: string }): string => prose`
			transform error:

			${a.error}
		`,
		details: (): string => prose`
			The ogygia MCP server printed this when one of its tools ran ogygia's transform on a
			component and the transform threw. The MCP server was removed in 0.18: see
			\`command_removed\`.
		`,
		until: '0.19'
	}
};

/** The warnings: none. */
export const OGYGIA_WARNINGS = {};

type Own = MessagesOf<typeof OGYGIA_ERRORS, typeof OGYGIA_WARNINGS>;
const own: Own = define_messages(OGYGIA_ERRORS, OGYGIA_WARNINGS);
/** `line(code, args)`: the message as a string, its wording then its code's page. The command runs
 *  in Node, never in a page, so the wording prints in every build. */
export const line: Own['line'] = own.line;
