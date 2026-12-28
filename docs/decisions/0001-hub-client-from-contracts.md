# 1. The web client is typed by `contracts`, not by the hub's Hono type

**Problem.** `ARCHITECTURE.md` asks for a client typed from the hub's route types, and also says `apps/web` imports only `contracts`, `diff` and `ui`. Hono's own client needs `typeof app` from `apps/hub`. Even a type-only import breaks the rule and pulls every adapter's types into the web app.

**Decision.** Each endpoint is one `RouteContract` in `packages/contracts`: method, path and Zod response. The hub registers `route.path` and answers with `c.json<TheType>(...)`. The web app calls `callHub(route)`, which gets its type from the same schema and also checks the real response against it.

**Consequences.** Hub and web can't disagree without a type error or an `unexpected` result. Hono's client is not used. `RouteContract` covers only what exists today; request bodies, path parameters and other methods are added to it with the first route that needs them.
