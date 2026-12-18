# Contributing to sidecanvas

You can help by reproducing a bug, testing an open pull request, improving an example or changing the code. Read the [code of conduct](CODE_OF_CONDUCT.md) and [AI contribution policy](AI_POLICY.md) before submitting work.

## Before you start

- **Security reports** belong in a [private report](SECURITY.md). Keep credentials, private board content and unredacted logs out of public threads.
- **Bugs** start with a problem you observed. Search [existing issues](https://github.com/Stormix/sidecanvas/issues) and [open pull requests](https://github.com/Stormix/sidecanvas/pulls). If someone is working on it, add your reproduction steps or verification results there. Otherwise use the [bug report form](https://github.com/Stormix/sidecanvas/issues/new?template=bug-report.yml).
- **New behavior** starts with a [feature request](https://github.com/Stormix/sidecanvas/issues/new?template=feature-request.yml). Describe the task and where the current workflow gets in the way. Wait for maintainer agreement before building a new feature, a broad refactor or a dependency change.

Without write access, a pull request must close an issue a maintainer has labeled `Planned`, which they add once they agree on the bug or feature. You can have three pull requests open at a time. Each one should solve one problem, including any related code, tests and documentation. A check enforces both rules.

## Triage

The fastest way to help is to help close things, and none of it needs a pull request.

- **Duplicates.** Comment with a link to the original issue or pull request.
- **Fixed bugs.** If an open issue no longer happens on the latest release or `main`, say so and give the version or commit.
- **Existing pull requests.** Search open pull requests before you start. If one covers your problem, try it and comment with what you saw instead of opening a second one.

## Setup

Use the latest Node.js 24 LTS or Node.js 26 with pnpm 12. The CLI bundle targets Node.js 24. From the repository root, run

```sh
pnpm install --frozen-lockfile
pnpm build
```

The workspace uses pnpm and Turborepo. The root package builds the CLI and web assets for distribution.

| Directory | Responsibility |
| --- | --- |
| `apps/cli` | CLI commands, MCP tools, local discovery and remote links |
| `apps/web` | React and tldraw UI for local and hosted boards |
| `apps/hosted` | Cloudflare Worker, board access, Durable Objects and R2 |
| `packages/server` | Board logic and local HTTP server |
| `packages/shared` | Protocol, records, geometry and layout |
| `tools/typescript-config` | Shared TypeScript settings |
| `tools/oxlint-plugins` | Custom lint rules from the monorepo template |

See the [architecture overview](docs/ARCHITECTURE.md) and [protocol reference](docs/CONTRACTS.md).

## Try your changes

From a disposable directory, start the built server with an absolute path to the checkout.

```sh
node /absolute/path/to/sidecanvas/dist/cli/index.js serve
```

Open the printed URL. In a second terminal in the same disposable directory, run the same command with `wait` in place of `serve`. Add a note and press **Send**. The waiting process should print a batch containing your note.

For Claude Code, point the project's `.mcp.json` at the build instead of `npx -y sidecanvas@0.1.0`. <!-- x-release-please-version -->

```json
{
  "mcpServers": {
    "sidecanvas": {
      "command": "node",
      "args": ["/absolute/path/to/sidecanvas/dist/cli/index.js", "mcp"]
    }
  }
}
```

The plugin pins the published package. Use the local command above to try unreleased changes.

For the hosted flow, follow the [Worker setup](apps/hosted/README.md) and run `pnpm --filter @sidecanvas/hosted dev`. Use a throwaway board and local development credentials. When changing permissions, try both an owner and a second signed-in user.

## Checks

Run the relevant checks as you work. Before a code submission, run the full sequence from the repository root.

```sh
pnpm check
pnpm check-types
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm test:e2e
```

Oxlint checks the code and Oxfmt handles formatting. Use `pnpm format` to apply the repository style. TypeScript files use kebab-case names, two spaces, semicolons, double quotes and single quotes in JSX. Follow nearby examples.

For a bug fix, demonstrate the failure before the change and the corrected result after it. Extend an existing behavior test when it covers the same path. For a visual change, attach before and after screenshots to the pull request. A short recording helps with motion or timing. Use sample board content.

## Keeping changes compatible

- Keep `packages/shared` free of DOM, React, tldraw editor and Node dependencies. Update [the contract](docs/CONTRACTS.md) when changing a wire format or API. Check both the local server and hosted board when changing shared behavior.
- Keep all tldraw packages pinned to one version. Upgrade them together and replace [the bundled SDK license](licenses/tldraw-LICENSE.md) with the verbatim license from the matching upstream tag. Leave the watermark and license checks intact.
- For changes to CLI commands or MCP tools, update the [reference](docs/reference.md), [agent setup guide](docs/agents.md), [llms.txt](llms.txt), [plugin skill](plugin/skills/sidecanvas/SKILL.md) and [standalone skill](examples/skills/sidecanvas/SKILL.md).

## Commits and pull requests

Use [Conventional Commits](https://www.conventionalcommits.org/) for commits and pull request titles. Choose a scope from the app or package, such as `fix(web): keep board settings visible on narrow screens`. Use a lowercase imperative subject, at most 72 characters, without a trailing period. Describe breaking changes and how users can migrate.

When creating a branch, use a lowercase name such as `bugfix/123-missed-send` or `feature/export-board`. Open the pull request against `main`. Link a resolved issue with `Closes #123`.

Use the [pull request template](.github/pull_request_template.md) to explain the problem, your change, what you checked and what you observed. Mention any gaps and disclose significant [AI assistance](AI_POLICY.md). A small change can cover this in a few sentences.

## Packaging and releases

Run `pnpm run pack:cli` to build `dist/npm/sidecanvas.tgz`. In a temporary directory, run `npx -y --package=file:/absolute/path/to/sidecanvas/dist/npm/sidecanvas.tgz sidecanvas --version`. The explicit package and executable keep Windows from opening a file association dialog.

The [release guide](docs/RELEASING.md) covers the first publish and subsequent GitHub Actions releases. Add any new version pins to `extra-files` in [release-please-config.json](release-please-config.json). Before merging a release pull request, validate the plugin and marketplace.

```sh
claude plugin validate ./plugin
claude plugin validate .
```

## License

Contributions to sidecanvas are licensed under the [GNU AGPL v3](LICENSE), including the additional permission in [NOTICE](NOTICE) that lets sidecanvas combine with the tldraw SDK. By opening a pull request you agree to license your contribution on those terms. The tldraw SDK and other third-party code keep their own terms.
