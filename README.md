<p align="center">
  <img src="./assets/prod/better-black-web-icon-192x192.png" width="80" height="80" alt="Better Code logo" />
</p>

<h1 align="center">Better Code</h1>

<p align="center">A desktop app that runs the coding agents on your machine behind one fast interface.</p>

<p align="center">
  <a href="https://github.com/whoyoux/better-code/releases/latest"><strong>Download</strong></a> ·
  <a href="./docs/README.md">Docs</a>
</p>

Better Code works with Claude Code, Codex, Cursor, OpenCode, Grok Build, Antigravity, Kiro, Kilo, Pi, Muse Code, fx, and any [ACP](./docs/user/providers-acp.md) agent. If an agent is set up on your computer, Better Code can control it.

## What you get

- **Your subscriptions.** Better Code does not resell tokens. It drives the agents you are already signed in to.
- **Every agent in one place.** Change models in the middle of a thread. Let Claude hand a task to Codex.
- **Local only.** Everything runs on your computer. Better Code has no accounts, no cloud services, and no telemetry.
- **Git built in.** Each thread can work in its own worktree. Review the diff, then commit, push, and open a pull request with one button.
- **AI Factory.** Plan a bigger piece of work in a chat, then let several agents build, test, and review it while you follow along on a board.

## AI Factory

![AI Factory board with tasks moving from To do to Done, next to an open task with review comments](./docs/images/ai-factory.png)

An orchestrator splits the work into stages and tasks. One agent builds each task and another one tests it. You choose the models, set a cost limit, and see what every task cost. The result waits on its own Git branch until you merge it.

Turn on **Factory** under the message box, or ask the agent you are already talking to. See the [AI Factory guide](./docs/user/factory.md).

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

## License

MIT. See [LICENSE](./LICENSE).
