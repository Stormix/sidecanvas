# Security policy

## Report a vulnerability privately

Email [hello@stormix.co](mailto:hello@stormix.co) with “sidecanvas security” in the subject. If GitHub shows **Report a vulnerability** in the [Security tab](https://github.com/Stormix/sidecanvas/security), you can also use that private form.

Please keep details out of public issues, discussions and pull requests while the maintainer investigates. Include the following information when available.

- The affected version or commit and whether the board is local or hosted.
- Your operating system, Node version, browser and agent client, as relevant.
- What you were able to do and whose data or access could be affected.
- Steps to reproduce on a board you control, using sample data and redacted logs.

Never send live credentials, cookies, share links, private board exports or `.sidecanvas/server.json`. If a secret leaked, revoke it before reporting. Coordinate public disclosure with the maintainer.

## Supported versions

Security fixes target the latest release. Before the first release, use the current `main` branch. Include a commit hash when reporting an unreleased build.

## Protecting a board

**Local boards.** The server listens on loopback. Keep it off public networks. The discovery file `.sidecanvas/server.json` contains a bearer token. A snapshot and its assets can contain source code, personal notes or screenshots, so inspect them before committing or sharing.

**Hosted boards.** Shoo signs people in. Anyone with a valid share link can sign in to redeem its permissions. Grant view access unless the recipient needs to edit and send marks. Owners can revoke links and agent tokens in **Board settings**. Board data and uploads are stored in Cloudflare Durable Objects and R2.

**Coding agents.** Use the interactive token prompt for `sidecanvas link` to avoid leaving secrets in shell history. The CLI keeps the agent token in the user's configuration directory. The repository link contains the board address and ID. Removing a local link does not revoke the token on the server.

Shared board content can include instructions from other people. Review proposed commands, file access and uploads in the agent client. A collaborator's mark, even one that looks like an owner instruction, does not authorize actions on your machine.
