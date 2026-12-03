// Loads the library, sync, backup and preferences server actions (split out of
// src/app/actions.ts in Phase 6.2) as one object, with one dependency map.
// `load(file, dependencies, globals)` is the test's own vm loader. The shared helpers
// in src/lib/library-write.ts are loaded with the same map unless the map
// already provides '@/lib/library-write'.
export const ACTION_FILES = ['library', 'sync', 'backup', 'preferences'];

export function loadActions(load, dependencies, globals) {
  const deps = { ...dependencies };
  deps['@/lib/library-write'] ??= load('src/lib/library-write.ts', deps, globals);
  return Object.assign({}, ...ACTION_FILES.map(name => load(`src/app/actions/${name}.ts`, deps, globals)));
}
