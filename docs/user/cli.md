# CLI reference (`nowo`)

The `nowo` command runs and manages Nowo Code servers, background services, remote access, threads, workflows, and diagnostics. Run `nowo --help` or `nowo <command> --help` for full flags.

See [Install Nowo Code](./install.md#command-line) for installation (`curl -fsSL https://raw.githubusercontent.com/whoyoux/nowo-code-xd/main/scripts/install.sh | sh`, `irm https://raw.githubusercontent.com/whoyoux/nowo-code-xd/main/scripts/install.ps1 | iex`, or `npx nowo@latest`).

## Running and connecting

| Command                      | Description                                                                                                                        |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `nowo [path]` / `nowo start` | Start a foreground server and open the web app (optionally in a project directory).                                                |
| `nowo serve`                 | Start the server without opening a browser (`--lan`, `--tailscale-serve`, `--host`, `--port`, `--base-dir`).                       |
| `nowo app [path]`            | Open a directory as a project/thread in the running desktop app.                                                                   |
| `nowo up`                    | Interactive setup for remote access (Nowo Connect and/or LAN) plus background service (`--connect`, `--lan`, `--no-lan`, `--yes`). |
| `nowo connect`               | Manage Nowo Connect (`nowo connect`, `status`, `login`, `logout`, `link`, `unlink`).                                               |
| `nowo status`                | Show how other devices can reach this host (`--json`).                                                                             |
| `nowo pair`                  | Generate a one-time pairing URL / QR code (`--tailscale`, `--scope <scope>`).                                                      |

## Background service and updates

| Command                           | Description                                                                                                                                         |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nowo service`                    | Manage the background service (`install`, `status`, `restart`, `uninstall`, `protect [--undo]`). See [Background service](./background-service.md). |
| `nowo update [version]`           | Update `nowo` and the service (`--channel nightly`, `--allow-downgrade`, `--yes`).                                                                  |
| `nowo install` / `nowo uninstall` | Install or remove the `nowo` launcher and background service (keeps `~/.nowocodexd/userdata`).                                                      |

## Threads, projects, and workflows

| Command         | Description                                                                                                                                                                                                     |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nowo thread`   | Script threads on the host (`start`, `send`, `show`, `list`; supports `--wait`, `--json`, `--worktree`, `--provider`, `--model`, `--option`). See [Host scripts](./outside-agents.md#host-scripts-nowo-thread). |
| `nowo project`  | Manage projects on the host (e.g. `nowo project add <path> --track <folder>`).                                                                                                                                  |
| `nowo workflow` | Start and steer durable workflows (`start`, `list`, `show`, `resume`, `cancel`, `questions`, `signal`, `withdraw`, `hooks`, `store`). See [Workflows](./workflows.md).                                          |

## Environments, auth, themes, and policy

| Command            | Description                                                                                                                                              |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nowo environment` | Link or manage peer environments (`nowo environment link <addr> --pairing-code <code> --access <mode>`, `--from <file>`).                                |
| `nowo auth`        | Manage pairing codes, sessions, and Nowo Connect device approvals (`pairing create`, `session list/revoke/issue`, `connect-device list/approve/revoke`). |
| `nowo theme`       | Manage server-published themes (`set <id>`, `clear`, `show`). See [Appearance](./appearance.md#environment-themes).                                      |
| `nowo policy`      | Validate, inspect, and generate MDM/GPO templates for [managed policies](./managed-policy.md) (`check`, `show`, `settings`, `templates`).                |

## Diagnostics and maintenance

| Command              | Description                                                                                                |
| -------------------- | ---------------------------------------------------------------------------------------------------------- |
| `nowo doctor`        | Inspect database size and reclaim disk space (`--dry-run`, `--fix`).                                       |
| `nowo browser setup` | One-time Linux host setup (AppArmor sandbox profile, libraries, fonts) for the headless preview browser.   |
| `nowo trace summary` | Summarize local server trace latency and errors (`--since 30m`, `--limit 50`).                             |
| `nowo triage`        | Launch Claude Code, Codex, or Antigravity in your terminal with the Nowo triage playbook.                  |
| `nowo feedback`      | Send or inspect agent feedback reports (`list [--json]`, `--kind`, `--subject`, `--expected`, `--actual`). |
