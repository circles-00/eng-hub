# 2. How the dependency rules are applied, and what they say about `testing`, `ui` and test files

**Problem.** The rules in `ARCHITECTURE.md` don't say what `testing`, `ui` and `apps/hub` may import, or how an adapter's tests reach the shared contract suites and fakes. dependency-cruiser also sees only JavaScript and TypeScript imports, not CSS, workers or globs.

**Decision.** `mayImport` in `scripts/package-boundaries.ts` holds what each package may import:

- `testing` imports `contracts`, `core` and `diff`.
- `ui` imports no other package of ours, because it knows nothing about the domain.
- `apps/hub` may import `contracts`, `core`, `diff` and the adapters, but not `ui`, `testing` or `apps/web`.
- `*.test.ts` and `*.test.tsx` files in `core`, the adapters and `apps/hub` may also import `testing`. Product code may not. `contracts`, `diff`, `ui` and `apps/web` keep their strict rule in tests too.

`bun run deps` applies it with two checks.

**dependency-cruiser** follows imports between modules:

- Code in `apps/` and `packages/` imports only its own files, npm packages it declares, and allowed packages through their `index.ts`.
- Nothing imports a test file, or fakes could reach the product through one.
- In `apps/` and `packages/`, product code outside `testing` imports nothing from a `fixtures/` folder, or from a package's `dist/` or `coverage/`.

**`scripts/check-references.ts`** reads the text of the files in each package, comments included:

- It refuses a relative path that leads out of the file's own package, whatever the syntax around it.
- It refuses the name of one of our packages where the rules above do not allow it, or with a path after it.
- It does not read Markdown, `node_modules`, `fixtures/` folders, or a package's own `dist/` and `coverage/`.
- `exemptions` at the top of the file lists everything else it lets through: the shared TypeScript settings, the hub serving the built web app, the default data folder, package names in `package.json`, and relative paths in test files.

A new package fails `bun run check` until it is in `mayImport` and in the separate copy in `scripts/dependency-rules.test.ts`. The copy is there so that the test does not trust what it is testing.

**Limits.** The reference check reads text, so it misses:

- a path assembled from pieces that are each harmless, such as `join(here, '..', '..')`
- a path written with escapes
- an absolute path, or one written from the repository root without `..`, such as `packages/db/src/worker.ts`
- a symbolic link used from CSS
- a file in `fixtures/`, `dist/` or `coverage/` that product code names in another way than an import
