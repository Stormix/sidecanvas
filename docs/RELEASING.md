# Releasing sidecanvas

The private `sidecanvas-workspace` root tracks one release version for the repo. Users install the public `sidecanvas` CLI, which bundles its runtime dependencies and the web app. Always publish the tarball built by `pnpm run pack:cli` from the workspace root. The CLI and plugin use the same release number.

## First release

The owner publishes 0.1.0 manually. Until the remote tag `v0.1.0` exists, pushes to `main` skip release-please and the npm publish job.

### Prepare the package

Use Node 24 or newer and the pnpm version pinned in the root `package.json`. From a clean checkout of the commit to release, record the output of `git rev-parse HEAD`. Then run these checks.

```sh
pnpm install --frozen-lockfile
pnpm run check
pnpm run typecheck
pnpm test
pnpm run pack:cli
pnpm exec playwright install chromium
pnpm run test:e2e
tar -tf ./dist/npm/sidecanvas.tgz
tar -xOf ./dist/npm/sidecanvas.tgz package/package.json
```

Check the packed manifest for `sidecanvas` at version `0.1.0`, a `sidecanvas` executable, no private flag set to true and no runtime dependencies. Check the archive for the bundled CLI, web app, plugin, licenses, README and notices. Keep source maps, credentials and development files out of the tarball.

In an empty directory outside the repo, run the exact tarball with its absolute path. Use the `file:` prefix on Windows too.

```sh
npx -y --package="file:/absolute/path/to/dist/npm/sidecanvas.tgz" sidecanvas --version
```

### Publish and verify 0.1.0

Once the owner approves the public release, make `Stormix/sidecanvas` public on GitHub. Enable two-factor authentication on npm. Check availability with `npm view sidecanvas`. An `E404` means the registry has no visible package under that name. Other failures need investigation.

Run the following in the workspace root and complete npm's authentication prompts directly.

```sh
npm login
npm whoami
npm publish ./dist/npm/sidecanvas.tgz --access public --provenance=false
npm view sidecanvas@0.1.0 version
```

The manual publish has no CI provenance. Confirm `npx -y sidecanvas@0.1.0 --version` prints `0.1.0` in an empty directory.

### Enable automated releases

1. Configure npm trusted publishing for `Stormix/sidecanvas` and workflow `release.yml` with no environment. Use the package settings or a recent npm CLI with the following commands.

   ```sh
   npm trust github sidecanvas --file release.yml --repo Stormix/sidecanvas --allow-publish
   npm trust list sidecanvas
   ```

2. In the npm package settings, choose **Require two-factor authentication and disallow tokens** for publishing. The workflow uses OpenID Connect (OIDC) and has no long-lived npm token.
3. In the GitHub repository's Actions settings, enable **Allow GitHub Actions to create and approve pull requests** so release-please can open its release PR.
4. Create the GitHub release and tag on the exact commit recorded above. Replace `PUBLISHED_COMMIT_SHA` with that SHA.

   ```sh
   gh release create v0.1.0 --target PUBLISHED_COMMIT_SHA --title v0.1.0 --notes "First release."
   ```

The tag establishes the release baseline. The next push to `main` enables release-please. Creating the tag alone does not publish to npm.

## Later releases

Use [Conventional Commits](https://www.conventionalcommits.org/) on `main`. A `fix` triggers a patch, a `feat` triggers a minor release, and a breaking change before 1.0 bumps the minor version.

Release-please maintains one release PR for the root component. It updates the root `package.json`, `.release-please-manifest.json` and `CHANGELOG.md`. The `extra-files` entries in `release-please-config.json` synchronize the CLI version in `apps/cli/package.json`, the Claude Code plugin version and monitor command, MCP configs, skill copies and documentation.

When adding a version pin, register the file in `extra-files`. Use a JSON path for JSON fields. Mark each versioned line of Markdown or TOML with `x-release-please-version`, or surround a block with `x-release-please-start-version` and `x-release-please-end`. Release-please expands arrays in generated JSON, so Oxfmt skips those managed files.

Before merging, confirm that the CLI and plugin versions agree and validate the plugin with `claude plugin validate ./plugin` and `claude plugin validate .`. Merging the release PR creates the GitHub release and its tag. Only a newly created release starts the publish job.

The publish job checks out that tag, installs the locked workspace with pnpm, runs the checks and builds `dist/npm/sidecanvas.tgz`. It verifies the packed name and version against the tag. Only this job receives `id-token: write`. It runs the following command using npm trusted publishing.

```sh
npm publish ./dist/npm/sidecanvas.tgz --access public --provenance
```

Verify the new version with `npm view sidecanvas@X.Y.Z`, check the provenance badge on npmjs.com and run `npx -y sidecanvas@X.Y.Z --version` from an empty directory. Claude Code users can update with `claude plugin marketplace update sidecanvas` and `claude plugin update sidecanvas@sidecanvas`.

## Recovery

- If publishing fails after tagging, check whether npm already has that version before retrying. For a transient failure, rerun the failed publish job against the original tag. A code fix needs a new release.
- If trusted publishing fails, compare `npm trust list sidecanvas` against the repository and workflow filename. Check that the packed manifest's repository URL matches `Stormix/sidecanvas` and the OIDC permission is enabled on the publish job.
- If a broken version reaches npm, release a patch. When appropriate, warn users with `npm deprecate sidecanvas@X.Y.Z "Reason and fixed version"`.
