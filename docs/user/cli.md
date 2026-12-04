# CLI reference (`better`)

The `better` command runs and manages Better Code servers, background services, remote access, threads, workflows, and diagnostics. Run `better --help` or `better <command> --help` for full flags.

See [Install Better Code](./install.md#command-line) for installation (`curl -fsSL https://raw.githubusercontent.com/whoyoux/better-code/main/scripts/install.sh | sh`, `irm https://raw.githubusercontent.com/whoyoux/better-code/main/scripts/install.ps1 | iex`, or `npx better@latest`).

## Running and connecting

| Command                          | Description                                                                                                                          |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `better [path]` / `better start` | Start a foreground server and open the web app (optionally in a project directory).                                                  |
| `better serve`                   | Start the server without opening a browser (`--lan`, `--tailscale-serve`, `--host`, `--port`, `--base-dir`).                         |
| `better app [path]`              | Open a directory as a project/thread in the running desktop app.                                                                     |
| `better up`                      | Interactive setup for remote access (Better Connect and/or LAN) plus background service (`--connect`, `--lan`, `--no-lan`, `--yes`). |
| `better connect`                 | Manage Better Connect (`better connect`, `status`, `login`, `logout`, `link`, `unlink`).                                             |
| `better status`                  | Show how other devices can reach this host (`--json`).                                                                               |
| `better pair`                    | Generate a one-time pairing URL / QR code (`--tailscale`, `--scope <scope>`).                                                        |

## Background service and updates

| Command                               | Description                                                                                                                                         |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `better service`                      | Manage the background service (`install`, `status`, `restart`, `uninstall`, `protect [--undo]`). See [Background service](./background-service.md). |
| `better update [version]`             | Update `better` and the service (`--channel nightly`, `--allow-downgrade`, `--yes`).                                                                |
| `better install` / `better uninstall` | Install or remove the `better` launcher and background service (keeps `~/.bettercode/userdata`).                                                    |

## Threads, projects, and workflows

| Command           | Description                                                                                                                                                                                                       |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `better thread`   | Script threads on the host (`start`, `send`, `show`, `list`; supports `--wait`, `--json`, `--worktree`, `--provider`, `--model`, `--option`). See [Host scripts](./outside-agents.md#host-scripts-better-thread). |
| `better project`  | Manage projects on the host (e.g. `better project add <path> --track <folder>`).                                                                                                                                  |
| `better workflow` | Start and steer durable workflows (`start`, `list`, `show`, `resume`, `cancel`, `questions`, `signal`, `withdraw`, `hooks`, `store`). See [Workflows](./workflows.md).                                            |

## Environments, auth, themes, and policy

| Command              | Description                                                                                                                                                |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `better environment` | Link or manage peer environments (`better environment link <addr> --pairing-code <code> --access <mode>`, `--from <file>`).                                |
| `better auth`        | Manage pairing codes, sessions, and Better Connect device approvals (`pairing create`, `session list/revoke/issue`, `connect-device list/approve/revoke`). |
| `better theme`       | Manage server-published themes (`set <id>`, `clear`, `show`). See [Appearance](./appearance.md#environment-themes).                                        |
| `better policy`      | Validate, inspect, and generate MDM/GPO templates for [managed policies](./managed-policy.md) (`check`, `show`, `settings`, `templates`).                  |

## Diagnostics and maintenance

| Command                | Description                                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| `better doctor`        | Inspect database size and reclaim disk space (`--dry-run`, `--fix`).                                       |
| `better browser setup` | One-time Linux host setup (AppArmor sandbox profile, libraries, fonts) for the headless preview browser.   |
| `better trace summary` | Summarize local server trace latency and errors (`--since 30m`, `--limit 50`).                             |
| `better triage`        | Launch Claude Code, Codex, or Antigravity in your terminal with the Better triage playbook.                |
| `better feedback`      | Send or inspect agent feedback reports (`list [--json]`, `--kind`, `--subject`, `--expected`, `--actual`). |
