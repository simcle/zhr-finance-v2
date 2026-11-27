# Allocation Settings mounted DOM regression

From the repository root, install the locked workspace dependencies with `npm ci`.
Use Node.js 24.15.0 or newer within Node 24 (jsdom 31's supported Node 24 range).

Run the isolated regression:

```sh
npm run test:dom --workspace apps/web
```

It also runs automatically through both existing workflows:

```sh
npm test --workspace apps/web
npm test --workspaces
```

The web workspace declares jsdom as a development dependency; the root lockfile
pins its dependency graph. No global packages, external project installations,
environment overrides, browser server, credentials, or database are required.

The regression mounts the real Vue Allocation components and Headless UI in
jsdom. It checks trigger-only placeholders, real version options, keyboard
selection, explicit activation review without dispatching mutations, dialog
container radii, cancellation, and focus restoration. All service I/O is mocked;
mutation dispatch throws if attempted.

jsdom does not perform browser layout. ResizeObserver and scrollIntoView are
stubbed for focus tests. Desktop geometry, overflow, and visual appearance still
require browser review. jsdom is imported only by the test helper, not application
source, and is not part of the Vite production entry graph.
