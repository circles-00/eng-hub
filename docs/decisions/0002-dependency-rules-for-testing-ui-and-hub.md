# 2. How the dependency rules are applied, and what they say about `testing`, `ui` and test files

**Problem.** The rules in `ARCHITECTURE.md` don't say what `testing`, `ui` and `apps/hub` may import, or how an adapter's tests reach the shared contract suites and fakes. dependency-cruiser also sees only JavaScript and TypeScript imports, not CSS, workers or globs.

**Decision.** `scripts/package-boundaries.ts` holds the table of what each package may import:

- `testing` imports `contracts`, `core` and `diff`.
- `ui` imports no other package of ours, because it knows nothing about the domain.
- `apps/hub` may import `contracts`, `core`, `diff` and the adapters, but not `ui`, `testing` or `apps/web`.
- `*.test.ts` and `*.test.tsx` files in `core`, the adapters and `apps/hub` may also import `testing`. Product code may not. `contracts`, `diff`, `ui` and `apps/web` keep their strict rule in tests too.

`bun run deps` applies it with two checks:

- **dependency-cruiser** follows imports between modules. Code in `apps/` and `packages/` imports only its own files, npm packages it declares, and allowed packages through their `index.ts`. Nothing imports a test file, or fakes could reach the product through one.
- **`scripts/check-references.ts`** reads every file in `apps/*/` and `packages/*/` except Markdown, `node_modules` and the web build. It refuses any relative path that leads out of the file's own package, whatever the syntax around it, and any `@eng/` name the table does not allow. Its few exemptions are listed at the top of the file. A path in a comment counts too.

A new package fails `bun run check` until it is in that table and in the separate copy in `scripts/dependency-rules.test.ts`, which is there so that the test does not trust what it is testing.

**Limits.** The reference check reads text, so it misses a path assembled from pieces that are each harmless (`join(here, '..', '..')`), one written with escapes, an absolute path, and a symbolic link used from CSS.
