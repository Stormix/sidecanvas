# Third-party notices

The [GNU AGPL v3](LICENSE), with the additional permission in [NOTICE](NOTICE), covers sidecanvas code. The [distribution notice](NOTICE) lists the third-party software in the web and CLI bundles. The npm package includes the license texts under [licenses](licenses).

## tldraw

The canvas and sync server use [tldraw 5.7.0](https://github.com/tldraw/tldraw/tree/v5.7.0). The [tldraw SDK license](licenses/tldraw-LICENSE.md) governs the editor, sync and associated assets. See the [MIT notice](licenses/tldraw-MIT-LICENSE.md) for tldraw packages that ship under MIT. Production use of the SDK requires a suitable tldraw license.

## shadcn/ui

The components in `apps/web/src/components/ui` adapt [shadcn/ui](https://github.com/shadcn-ui/ui) for sidecanvas controls, keyboard shortcuts, menus and tooltips. They retain the [shadcn MIT license](licenses/shadcn-ui-LICENSE.txt).

## Development tooling

The custom Oxlint rules in `tools/oxlint-plugins` come from [Stormix/monorepo-template at cc7bbcc](https://github.com/Stormix/monorepo-template/tree/cc7bbccd0622f93127072bfeb49e6616da6253af/tools/oxlint-plugins). The workspace name and formatting follow sidecanvas conventions. The source checkout includes the upstream MIT license in `tools/oxlint-plugins/LICENSE`. The plugin is used only during development.
