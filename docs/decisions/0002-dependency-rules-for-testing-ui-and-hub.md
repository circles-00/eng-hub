# 2. Dependency rules for `testing`, `ui` and test files

**Problem.** The rules in `ARCHITECTURE.md` don't say what `testing`, `ui` and `apps/hub` may import, or how an adapter's tests reach the shared contract suites and fakes.

**Decision.**

- `testing` imports `contracts`, `core` and `diff`.
- `ui` imports no other package of ours, because it knows nothing about the domain.
- `apps/hub` imports everything except `ui`, `testing` and `apps/web`.
- `*.test.ts` files in `core`, the adapters and `apps/hub` may also import `testing`. Product code may not. `contracts`, `diff`, `ui` and `apps/web` keep their strict rule in tests too.
- Nothing imports a test file, or fakes could reach the product through one.
- Code in `apps/` and `packages/` imports only its own files, npm packages it declares, and allowed packages through their `index.ts`. Everything else, such as `scripts/`, `e2e/` and root files, is refused without being listed.
- A new package fails the check until it is added to `.dependency-cruiser.mjs` and to the table in `scripts/dependency-rules.test.ts`.
