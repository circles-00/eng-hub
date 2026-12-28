# 4. How shared components work under the hub's content policy, and where their gallery lives

**Problem.** The hub refuses inline styles. Radix `Select`, the overlay of `Dialog`, and a modal `DropdownMenu` each add a `<style>` element, so they would break. Components also need a page that shows every state, which must never reach the product.

**Decision.** The policy stays as strict as it was.

- `Select` is the browser's own `<select>`, drawn by us where `appearance: base-select` exists and the pointer is a mouse. Phones use their own picker.
- `Dialog` uses Radix without its overlay. Our own layer behind it takes scrolls and taps.
- `Menu` is not modal. A clear layer behind it takes the tap that closes it.
- Checkbox and switch are native inputs. Tabs and tooltip are plain Radix.

React sets `style` through script, which the policy allows.

The gallery is its own small Vite page in `packages/ui/gallery`. The product build starts at `apps/web/index.html` and never sees it. `bun run gallery` opens it. `bun run e2e` builds it into `packages/ui/dist` and serves it with the real hub's headers, and any policy error fails the tests.

**Consequences.** Before using another Radix part, look for `RemoveScroll` or a `<style>` element in it. While a dialog is open, the page behind can still be scrolled by script.
