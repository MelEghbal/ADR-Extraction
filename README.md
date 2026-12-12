# ADR Extraction

ADR Extraction is a VS Code extension that analyzes source files in the currently open workspace and uses an external OpenAI-compatible chat-completion service to identify and draft Architecture Decision Records (ADRs).

The extension is intended to reduce the manual effort of finding architectural decisions in a codebase and writing consistent ADR documents.

## Table of Contents

- [Features](#features)
- [Tech Stack](#tech-stack)
- [Architecture](#architecture)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
- [Environment Variables](#environment-variables)
- [Using the Extension](#using-the-extension)
- [External API](#external-api)
- [Database](#database)
- [Testing](#testing)
- [Development Workflow](#development-workflow)
- [Known Limitations](#known-limitations)
- [Changelog](#changelog)

## Features

- Analyzes TypeScript, JavaScript, TSX, and JSON files in the open workspace.
- Prioritizes project-level files such as `package.json`, `tsconfig.json`, Docker configuration, and entry-point files.
- Sends a bounded project summary to the configured chat-completion service.
- Identifies up to five significant architectural decisions.
- Presents the detected decisions in a multi-select Quick Pick.
- Creates proposed ADR Markdown files under `docs/decisions/`.
- Opens each generated ADR in the VS Code Markdown preview.
- Reads generated ADR files and requests an AI-based quality evaluation.
- Opens the evaluation result as a Markdown preview.

Generated ADRs use a Just the Docs-style front matter block and a consistent context, options, outcome, consequences, and pros-and-cons structure.

## Tech Stack

| Category | Technology |
| --- | --- |
| Platform | Visual Studio Code Extension API |
| Language | TypeScript 5.8, Node.js APIs |
| Runtime target | ES2022 |
| HTTP client | Browser-compatible `fetch` API available in the VS Code extension host |
| Environment configuration | dotenv |
| Generated document format | Markdown |
| Package manager | npm |
| Test framework | Mocha through `@vscode/test-cli` and `@vscode/test-electron` |
| Test assertions | Node.js `assert` |
| Linting | ESLint 9 with `@typescript-eslint` |

The `@google/genai`, `openai`, and `markdown-it` packages are declared in `package.json`, but the current implementation does not import or call them.

## Architecture

This is a single-process VS Code extension. It has no application server, database, frontend framework, or local REST API.

```mermaid
flowchart LR
    U[Developer] -->|Open workspace| VSCode[VS Code Extension Host]
    VSCode -->|Register commands| CMD[ADR commands]
    CMD -->|Scan allowed source files| FS[Workspace file system]
    FS -->|Project summary| CMD
    CMD -->|Chat completions request| API[Configured OpenAI-compatible service]
    API -->|Decisions or evaluation| CMD
    CMD -->|Write Markdown| ADR[docs/decisions/ADR-NNN.md]
    CMD -->|Show preview| MD[VS Code Markdown preview]
```

The extension walks the workspace, excludes `node_modules`, `.git`, `dist`, `build`, `out`, and `.vscode`, and considers only `.ts`, `.js`, `.tsx`, and `.json` files. It includes up to 10 file chunks, with a 2,000-character limit for priority files and a 500-character limit for other files.

## Project Structure

```text
.
├── .vscode/
│   ├── launch.json       # Runs the extension in a VS Code Extension Host
│   ├── settings.json     # Workspace TypeScript and file-search settings
│   └── tasks.json        # Default watch task for the extension
├── src/
│   ├── extension.ts      # Activation, commands, analysis, API calls, and file output
│   └── test/
│       └── extension.test.ts
├── CHANGELOG.md
├── eslint.config.mjs
├── package.json
├── package-lock.json
├── tsconfig.json
└── vsc-extension-quickstart.md
```

## Getting Started

### Prerequisites

- VS Code 1.102.0 or newer, matching the `engines.vscode` requirement.
- Node.js and npm. Exact Node.js and npm versions are not declared by the project.
- An API key for the external OpenAI-compatible service used by the implementation.

### Install

```powershell
git clone https://github.com/MelEghbal/ADR-Extraction.git
cd ADR-Extraction
npm install
```

`npm install` respects the checked-in `package-lock.json`. The repository also supports `npm ci` for a lockfile-based clean install:

```powershell
npm ci
```

### Configure Environment Variables

Create or update a `.env` file in the repository root:

```dotenv
API_KEY=<your-api-key>
```

At present, the extension loads dotenv from a hard-coded absolute path in `src/extension.ts`:

```text
D:/Courses/first-extension/.env
```

As a result, `.env` must be available at that exact path on the current implementation. This path is machine-specific and should be changed in source code to a portable workspace-relative path for use outside the original development environment.

Do not commit a real API key.

### Run the Extension

1. Open the repository folder in VS Code.
2. Run **Tasks: Run Build Task** or press `F5`.
3. VS Code will start the `watch` task and launch an Extension Development Host.
4. Open or select the project you want to analyze in the new VS Code window.
5. Open the Command Palette (`Ctrl+Shift+P`) and run one of the commands below.

The launch configuration compiles with the default build task before opening the extension host.

## Environment Variables

| Name | Required | Purpose | Example |
| --- | --- | --- | --- |
| `API_KEY` | Yes | Bearer token for the external chat-completions API | `<your-api-key>` |

No VS Code settings or `contributes.configuration` options are currently declared.

## Using the Extension

The extension registers two commands:

| Command ID | Command Palette title | Behavior |
| --- | --- | --- |
| `first-extension.generateADRs` | `generate ADR for the current project` | Scans the open workspace, identifies decisions, lets the user select them, and creates ADR Markdown files. |
| `first-extension.evaluateADRs` | `evaluate generated ADRs` | Reads Markdown files from `docs/decisions/` and requests an evaluation of their structure and quality. |

### Generate ADRs

1. Open a project folder in the VS Code workspace.
2. Run `generate ADR for the current project`.
3. Confirm the detected decisions in the Quick Pick.
4. The extension creates files under `docs/decisions/` in the opened workspace.

File names are sequential within each generation run:

```text
docs/decisions/ADR-001.md
docs/decisions/ADR-002.md
...
```

### Evaluate ADRs

1. Generate ADRs or manually place ADR Markdown files in `docs/decisions/`.
2. Run `evaluate generated ADRs`.
3. The extension reads every `.md` file in that directory and opens the evaluation in a Markdown preview.

## External API

The implementation calls `https://api.avalai.ir/v1/chat/completions` directly using an HTTP `POST` request.

Requests use:

- `Authorization: Bearer <API_KEY>`
- `Content-Type: application/json`
- An OpenAI-compatible `choices[0].message.content` response shape
- The model name `gpt-5.2`

There is no Swagger/OpenAPI document or local API. This project makes outbound requests only; it does not expose HTTP endpoints.

The API call helper retries failed requests up to three times. It retries HTTP 429 responses with a growing delay and retries other errors through the same helper. API response failures and missing response content are surfaced through VS Code warnings or fallback messages where implemented.

## Database

This project does not use a database, database migrations, or an ORM.

## Testing

The test command is:

```powershell
npm test
```

`npm test` runs the `pretest` script first:

```text
npm run compile
npm run lint
vscode-test
```

The current suite contains one generated sample test in [src/test/extension.test.ts](src/test/extension.test.ts). It asserts that searching `[1, 2, 3]` for values `5` and `0` returns `-1`; it does not currently test project analysis, command registration, API calls, retry behavior, ADR generation, or evaluation.

The test runner downloads and launches a VS Code test instance and runs the compiled extension tests. It requires access to the VS Code download service when the requested test version is not already available.

## Development Workflow

### Compile

```powershell
npm run compile
```

### Watch for changes

```powershell
npm run watch
```

### Run lint

```powershell
npm run lint
```

The current lint run reports three existing warnings in `src/extension.ts`; it reports no errors.

### Run tests

```powershell
npm test
```

## Known Limitations

- The dotenv path in `src/extension.ts` is absolute and machine-specific.
- Project analysis is heuristic and currently limited to 10 file chunks.
- Source files are truncated to a fixed character limit before being sent to the external service.
- ADR generation filenames are assigned by index rather than derived from decision titles.
- Evaluation reads every Markdown file in `docs/decisions/`, including files that may not be ADR documents.
- The test suite does not cover the extension's implemented behavior.
- The extension does not declare a VS Code setting for the API key or service endpoint.
- The external service name, availability, model support, pricing, and data retention are not defined in this repository.
- No screenshots or demos are included in the repository.

## Changelog

See [CHANGELOG.md](CHANGELOG.md) for release history.
