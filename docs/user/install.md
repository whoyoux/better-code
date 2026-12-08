# Install Better Code

Better Code runs coding agents on your computer (or server) and lets you control them from the desktop app or web app. Install Better Code on the machine where your agents will run first.

## Requirements

You need at least one installed, authenticated coding agent (provider) before starting a thread. You can launch Better Code first and set up providers from the [Welcome page](./welcome-page.md) or **Settings → Providers**.

## Command line

Install the `better` command to `~/.local/bin`:

```bash
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/whoyoux/better-code/main/scripts/install.sh | sh
```

```powershell
# Windows (PowerShell)
irm https://raw.githubusercontent.com/whoyoux/better-code/main/scripts/install.ps1 | iex
```

Set `BETTERCODE_CHANNEL=nightly` for nightly builds or `BETTERCODE_VERSION=<ver>` to pin a version. To try once without installing, run `npx better@latest` (requires Node.js; always runs the latest stable release).

| Task                          | Command                             |
| ----------------------------- | ----------------------------------- |
| Start server and open web app | `better` (or `better ./my-project`) |
| Start server without browser  | `better --no-browser`               |
| Update                        | `better update`                     |
| Reclaim database space        | `better doctor`                     |
| Uninstall                     | `better uninstall`                  |

If `better` reports a server is already running, connect with `better pair` or pass a separate `--base-dir`. Run `better --help` for all commands.

### Intel Macs

Better Code no longer ships builds for Intel Macs (neither the `better` binary nor the desktop app). Build a server from source with `vp` ([development runbook](https://github.com/whoyoux/better-code/blob/main/docs/operations/00_development.md#first-checkout)):

```bash
git clone https://github.com/whoyoux/better-code
cd bettercode && vp i && vp run build:desktop
node apps/server/dist/bin.mjs
```

## Desktop app

The macOS desktop app requires Apple Silicon. Download from [GitHub Releases](https://github.com/whoyoux/better-code/releases) or install via a package manager:

| Platform                | Command                                                                     |
| ----------------------- | --------------------------------------------------------------------------- |
| macOS                   | `brew install --cask better-code`                                           |
| Windows                 | `winget install BetterCode.BetterCode` or `scoop install extras/bettercode` |
| Debian / Ubuntu         | `sudo apt install ./Better-Code-*.deb`                                      |
| Arch Linux              | `yay -S bettercode-bin` (or `yay -S bettercode-nightly-bin`)                |
| Nix (flakes, Nix 2.30+) | `nix profile add github:NixOS/nixpkgs/nixos-unstable#bettercode`            |

- **Linux AppImage**: `chmod +x ./Better-Code-*.AppImage && ./Better-Code-*.AppImage` (x86_64 and ARM64). `.deb` self-updates with a password prompt; update AUR packages via your AUR helper (`yay -Syu`).
- **NixOS / Home Manager**: Add `pkgs.bettercode` to `environment.systemPackages` or `home.packages` (`bettercode-desktop` launches the app; `better` is included). Update via Nix rather than the in-app updater.

### The `better` command

The desktop app bundles `better` and sets it up on first launch (manage anytime under **Settings → About → better command**). Use **Add to PATH** if needed, then open a new terminal.

- **Open a folder in the running desktop app**: Run `better app` (or `better app ../my-project`) from a terminal, or drag folders from your file manager onto the desktop sidebar.

### Windows Subsystem for Linux

Select a WSL distro in **Settings → Sharing & access** to run agents and projects inside WSL (install provider CLIs inside that distro). Better Code manages its own server runtime inside WSL automatically.

## Providers

Open **Settings → Providers** (web or desktop), select the environment, and enable the providers you use. Installation and sign-in always happen on the **environment's machine**.

| Provider         | Install and authenticate                                                                                                 | Guide                                     |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| **Codex**        | Connect with ChatGPT in Settings, or install [Codex CLI](https://developers.openai.com/codex/cli) and run `codex login`. | [Codex](./providers-codex.md)             |
| **Claude**       | Install [Claude Code](https://claude.com/product/claude-code) and run `claude auth login`.                               | [Claude](./providers-claude.md)           |
| **Grok Build**   | Enable Grok Build and sign in in Settings, or set `CURSOR_API_KEY`.                                                      | [Grok Build](./providers-grok.md)         |
| **Antigravity**  | Install managed runtime and sign in with Google in Settings.                                                             | [Antigravity](./providers-antigravity.md) |
| **OpenCode**     | Install [OpenCode](https://opencode.ai) and run `opencode auth login`.                                                   | [OpenCode](./providers-opencode.md)       |
| **Kiro**         | Install [Kiro CLI](https://kiro.dev/docs/cli/) and run `kiro-cli login`.                                                 | [Kiro](./providers-kiro.md)               |
| **Pi**           | Install [Pi](./providers-pi.md) (Node.js 22.19+) and run `pi` → `/login`.                                                | [Pi](./providers-pi.md)                   |
| **Muse Code**    | Install [Muse Code](https://dev.meta.ai/docs/muse-code) and run `muse login`.                                            | [Muse Code](./providers-muse.md)          |
| **fx**           | Install [fx](https://fx.sh) and run `fx login`.                                                                          | [fx](./providers-fx.md)                   |
| **ACP Registry** | Add GitHub Copilot and other agents in **Settings → Providers → Add provider → Show more**.                              | [ACP](./providers-acp.md)                 |

- **Binary path**: If a CLI isn't on the server's `PATH` (common with version managers), set **Binary path** in the provider's settings.
- **Updates**: Click **Update now** on outdated provider cards (supports Homebrew, mise `latest`, npm/pnpm/Yarn/Bun/Volta/Vite+, or the CLI's own updater; update Nix, Chocolatey, or pinned mise installs manually).
- **Multiple instances**: Add extra provider instances for separate accounts, API keys, or custom endpoints (mark secret env vars as sensitive).

### Provider check timeouts

If a working CLI times out during Better Code's readiness check, increase its probe deadline (in milliseconds) in the server's environment and restart:

```bash
BETTERCODE_CODEX_PROBE_TIMEOUT_MS=60000 BETTERCODE_CLAUDE_PROBE_TIMEOUT_MS=60000 better --no-browser
```

| Provider     | Environment variable                       |
| ------------ | ------------------------------------------ |
| Codex        | `BETTERCODE_CODEX_PROBE_TIMEOUT_MS`        |
| Claude       | `BETTERCODE_CLAUDE_PROBE_TIMEOUT_MS`       |
| Grok Build   | `BETTERCODE_CURSOR_PROBE_TIMEOUT_MS`       |
| Antigravity  | `BETTERCODE_ANTIGRAVITY_PROBE_TIMEOUT_MS`  |
| Kiro         | `BETTERCODE_KIRO_PROBE_TIMEOUT_MS`         |
| fx           | `BETTERCODE_FX_PROBE_TIMEOUT_MS`           |
| Pi           | `BETTERCODE_PI_PROBE_TIMEOUT_MS`           |
| Muse Code    | `BETTERCODE_MUSE_PROBE_TIMEOUT_MS`         |
| OpenCode     | `BETTERCODE_OPENCODE_PROBE_TIMEOUT_MS`     |
| ACP Registry | `BETTERCODE_ACP_REGISTRY_PROBE_TIMEOUT_MS` |

## Next steps

- [User guide index](./README.md): overview of how Better Code works.
- [Working with threads](./thread-sidebar.md): start tasks and organize parallel work.
- [Permission modes](./permission-modes.md): control when agents ask before acting.
- [Updating Better Code](./updating.md): keep apps, servers, and providers up to date.
