// Real SQLite databases for tests (Phase 3). The migrations are applied once
// per test process with `prisma migrate deploy` into a template file, and each
// test gets its own copy. Node runs the generated client and src/lib modules
// directly (type stripping), so no build step is needed.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

const root = path.resolve(import.meta.dirname, '../..');
let templateDir;
let template;
let counter = 0;

function migrateTemplate() {
  templateDir = mkdtempSync(path.join(tmpdir(), 'drama-test-'));
  template = path.join(templateDir, 'template.db');
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    cwd: root, stdio: 'pipe', env: { ...process.env, DATABASE_URL: `file:${template}` },
  });
}

/** A migrated, empty database file and a Prisma client for it. */
export async function createTestDatabase() {
  if (!template) migrateTemplate();
  const file = path.join(templateDir, `test-${process.pid}-${++counter}.db`);
  copyFileSync(template, file);
  return { file, prisma: await clientFor(file) };
}

/** A Prisma client for an existing database file. */
export async function clientFor(file) {
  const { PrismaClient } = await import(path.join(root, 'src/generated/prisma/client.ts'));
  const { PrismaBetterSqlite3 } = await import('@prisma/adapter-better-sqlite3');
  return new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: file, fileMustExist: true }) });
}

/** Imports a src/ module natively (it must use relative `.ts` imports only). */
export function importSource(relative) {
  return import(path.join(root, relative));
}

/**
 * Loads a module that uses `@/` imports (e.g. server actions) through the vm
 * loader. Every import must be in `dependencies`.
 */
export function loadWithDependencies(relative, dependencies, globals = {}) {
  const exports = {};
  const source = ts.transpileModule(readFileSync(path.join(root, relative), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, {
    exports,
    require: (name) => { if (!(name in dependencies)) throw new Error(`Unexpected dependency ${name}`); return dependencies[name]; },
    Date, console, setTimeout, Buffer, ...globals,
  });
  return exports;
}

/** Creates a library title with sensible defaults. */
export async function addDrama(prisma, data = {}) {
  return prisma.drama.create({ data: { title: 'Test show', country: 'KR', ...data } });
}

/** `[{ n, episodes, airDate }]` → the stored tmdbSeasons JSON. */
export function seasonsJson(...seasons) {
  return JSON.stringify(seasons.map(([n, episodes = 16, airDate = '2020-01-01']) => ({ n, episodes, airDate, name: `Season ${n}` })));
}
