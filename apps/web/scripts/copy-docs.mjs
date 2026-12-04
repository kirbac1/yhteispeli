// The landing page shows the architecture and workflow diagrams from docs/, and /system the
// latest load-test numbers (docs/benchmark.json, written by npm run bench -w @yhteispeli/api). Copy them into
// public/docs/ before every dev run and build, so the site always shows what the docs hold.
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const docs = join(web, '..', '..', 'docs');
const out = join(web, 'public', 'docs');
mkdirSync(out, { recursive: true });
for (const name of ['architecture.svg', 'workflow.svg', 'integrations.svg', 'observability.svg', 'benchmark.json']) {
  try {
    copyFileSync(join(docs, name), join(out, name));
  } catch (err) {
    console.error(`Could not copy docs/${name} into apps/web/public/docs/ (${err.message}).`);
    console.error('Build from the repository root, with docs/ present (in Docker: COPY docs/*.svg before the build).');
    process.exit(1);
  }
}
