# Inkweld Frontend

## Overview

The Inkweld frontend is a modern, modular Angular application designed to provide a rich, real-time collaborative writing experience. It serves as the client interface for the Inkweld platform, enabling users to create, edit, and manage writing projects with seamless integration of AI assistance and real-time collaboration.

## Key Features

- Real-time collaborative editing using Yjs and ProseMirror
- Modular architecture with standalone Angular components
- Modern dependency injection using `inject()` syntax
- Comprehensive testing with Vitest and Playwright
- Theming and customization support
- API client abstraction for backend communication
- Strict linting and formatting rules for code quality
- Live word count and reading time estimate in the document editor status bar
- Markdown export with full inline formatting (links, images, underline, sup/sub, nested lists, real GFM table of contents)

## Architecture

```mermaid
graph TD
    User["User (Browser)"] -->|HTTP/WebSocket| App["Angular App"]
    App -->|API| ApiClient["API Client Services"]
    App -->|State Mgmt| Services["App Services"]
    App -->|Routing| Pages["Pages & Components"]
    App -->|Dialogs| Dialogs["Dialogs"]
    App -->|Guards| Guards["Route Guards"]
    App -->|Interceptors| Interceptors["HTTP Interceptors"]
    App -->|Theming| Themes["Themes"]
    App -->|Real-time| Yjs["Yjs Integration"]
    ApiClient -->|REST/WS| Backend["Inkweld Server"]
```

## Directory Structure

- `src/app/`
  - `components/` – Shared UI components
  - `pages/` – Top-level routed pages
  - `dialogs/` – Dialog components
  - `services/` – Application and API services
  - `guards/` – Route guards
  - `interceptors/` – HTTP interceptors
  - `directives/` – Shared directives
  - `models/` – TypeScript interfaces and models
  - `pipes/` – Custom pipes
  - `config/` – App-wide configuration
  - `utils/` – Utility functions
  - `editor/` – Barrel of ProseMirror plugin factories for the service layer
  - `app.component.*` – Root component
  - `app.config.ts` – Standalone app configuration (providers, routes, etc.)
  - `app.routes.ts` – Route definitions
- `src/api-client/` – Generated API client (never edit it by hand; see the root `AGENTS.md`)
- `src/themes/` – Theming and style resources
- `src/testing/` – Test utilities and mocks
- `src/environments/` – Environment-specific configs
- `public/assets/i18n/` – UI text (Transloco), one folder per language
- `e2e/` – Playwright tests ([README](e2e/README.md))

## Technology Stack

- **Framework:** Angular (standalone components, `inject()` DI, control flow directives)
- **State Management:** Service-based, with Angular signals and RxJS
- **Real-time Collaboration:** Yjs, y-websocket, y-prosemirror
- **Testing:** Vitest (unit tests), Playwright (end-to-end tests)
- **Linting and formatting:** ESLint with Angular ESLint; `bun fmt` with the Prettier config
- **Build Tools:** Angular CLI, esbuild-visualizer
- **Theming:** Angular Material, custom themes

## Development Setup

### Prerequisites

- Node.js 22 or higher
- [Bun 1.5+](https://bun.sh/)

### Installation

Install from the **repo root** (never `npm install` or `bun install` inside `frontend/` directly):

```bash
# From repo root
bun install
```

### Running the Development Server

```bash
npm start
# or
bun run start
```

The app will be available at `http://localhost:4200/`. A Browser profile works
without a server; for server profiles, also start the backend on port 8333
(`npm run dev` from the repo root starts both).

### Building the Project

```bash
npm run build
# or
bun run build
```

The built app is written to `dist/browser/`.

### Running Tests

- Unit tests (Vitest), then every Storybook story as a browser test (needs
  Playwright's Chromium: `npx playwright install chromium`):

```bash
npm test
```

> **Note**: Always use `npm test` for frontend unit tests. `bun test` is incompatible with the Angular test setup.

- End-to-end tests (Playwright):

```bash
npm run e2e
# or
bun run e2e
```

### Linting

```bash
npm run lint
# or
bun run lint
```

To automatically fix lint issues:

```bash
npm run lint:fix
# or
bun run lint:fix
```

### Storybook

Component workbench for the shared UI in `src/app/components`. Stories live
next to their component as `*.component.stories.ts`.

```bash
npm run storybook
# or
bun run storybook
```

Serves on <http://localhost:6006>. To produce a static build in
`storybook-static/`:

```bash
npm run build-storybook
```

Global styles, SCSS include paths and static assets are inherited from the
`inkweld-frontend:build:development` target, and `.storybook/preview.ts`
mirrors the app's root providers (zoneless change detection, `HttpClient`,
Transloco), so components render as they do in the app. The toolbar's theme
switcher toggles the same `light-theme` / `dark-theme` body classes that
`ThemeService` uses.

## Scripts

- `start` - Run development server
- `serve:prod` - Run the development server with the production build configuration
- `build` - Build project
- `watch` - Build in watch mode
- `test` - Run unit tests with Vitest, then the stories as browser tests
- `test:stories` - Run only the stories
- `test:coverage` - Run unit tests with coverage and enforce the thresholds
- `test:watch` - Run unit tests in watch mode
- `lint` / `lint:fix` - Linting commands
- `analyze` - Bundle analysis
- `upgrade-angular` - Upgrade Angular dependencies
- `fix-angular-control-flow` - Migrate to Angular control flow directives
- `e2e` - Run Playwright end-to-end tests (the local suite, then the online one)
- `storybook` - Run Storybook component workbench
- `build-storybook` - Build a static Storybook

## Unique Technical Features

- Full adoption of Angular standalone APIs and `inject()` for dependency injection
- Modern Angular control flow directives (`@if`, `@for`, `@switch`)
- Real-time collaborative editing with Yjs and ProseMirror
- Strict linting and formatting rules to maintain code quality
- Alias imports for cleaner and maintainable codebase

## Testing

- Vitest configured for Angular; `npm run test:coverage` and CI enforce coverage thresholds (80% statements, functions, lines; 60% branches)
- Playwright for end-to-end testing
- Test utilities and mocks located in `src/testing/`

## Deployment

- Static build output in `dist/browser/`
- Docker and Docker Compose support available (see root and server documentation for backend services)

## License

Inkweld is [MIT licensed](../LICENSE).
