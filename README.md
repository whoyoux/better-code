<p align="center">
  <img src="./assets/prod/better-black-web-icon-192x192.png" width="80" height="80" alt="Better Code logo" />
</p>

<h1 align="center">Better Code</h1>

<p align="center">A desktop app that runs the coding agents on your machine behind one fast interface.</p>

<p align="center">
  <a href="https://github.com/whoyoux/better-code/releases/latest"><strong>Download</strong></a> ·
  <a href="./docs/README.md">Docs</a>
</p>

Better Code works with Claude Code, Codex, Cursor, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, and any [ACP](./docs/user/providers-acp.md) agent. If an agent is set up on your computer, Better Code can control it.

## What you get

- **Your subscriptions.** Better Code does not resell tokens. It drives the agents you are already signed in to.
- **Every agent in one place.** Change models in the middle of a thread. Let Claude hand a task to Codex.
- **Local only.** Everything runs on your computer. Better Code has no accounts, no cloud services, and no telemetry.
- **Git built in.** Each thread can work in its own worktree. Review the diff, then commit, push, and open a pull request with one button.

## Install

Download the installer for macOS, Windows, or Linux from [Releases](https://github.com/whoyoux/better-code/releases/latest). The app checks GitHub Releases for updates.

## Development

Requires the Node and pnpm versions pinned in `package.json`, plus [Vite+](https://viteplus.dev) (`vp`).

```bash
vp i                      # install dependencies
vp run dev:desktop        # run the desktop app against a dev server
vp run dist:desktop:dmg   # build a macOS installer into release/
```

App data lives in `~/.bettercode`. The app registers the `bettercode://` URL scheme.

## Origin and license

Better Code is an unofficial fork based on the source code of [T3 Code](https://github.com/pingdotgg/t3code). It is not affiliated with, endorsed by, or maintained by T3 Tools, Inc. The source code is MIT licensed; see [LICENSE](./LICENSE).
