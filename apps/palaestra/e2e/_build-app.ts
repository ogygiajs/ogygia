// @why the workspace resolves @ogygia/machine and @ogygia/router to their source, which keeps the bug() marks their published build strips: a page built without strip() weighs more than an installed app's (test: pnpm bundle-size matches the base)
import { build } from 'vite';
import { strip } from 'anumana/build';

await build({ plugins: [strip()] });
