#!/usr/bin/env node
/**
 * `ogygia`: the command was removed in 0.18 (`init` and `site init` are sections of the ogygia
 * skill). Whatever is asked, it prints the coded message that says so and where the work went, and
 * fails. Bundled into one file; deleted in 0.19.
 */
import { line } from './internal/messages.ts';

const args = process.argv.slice(2);
const first_flag = args.findIndex((arg) => arg.startsWith('-'));
const words = first_flag === -1 ? args : args.slice(0, first_flag);
process.stderr.write(`${line('command_removed', { command: words.join(' ') })}\n`);
process.exitCode = 1;
