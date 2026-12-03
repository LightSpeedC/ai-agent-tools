import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCli } from './cli.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');

const code = await runCli(process.argv.slice(2), {
	root,
	platform: process.platform,
	out: (s) => { console.log(s); },
	err: (s) => { console.error(s); },
});
process.exit(code);
