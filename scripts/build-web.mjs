// Assemble the static site: web/* plus the shared agent core under public/core/.
import { cp, rm, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'public');
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(path.join(root, 'web'), out, { recursive: true });
await cp(path.join(root, 'src/core'), path.join(out, 'core'), { recursive: true });
console.log(`Static site written to ${path.relative(process.cwd(), out) || out}`);
