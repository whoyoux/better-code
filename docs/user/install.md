# Install Better Code

Better Code runs coding agents on your computer (or server) and lets you control them from the desktop app, web app, or mobile app. Install Better Code on the machine where your agents will run first.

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

| Task                          | Command                                                                     |
| ----------------------------- | --------------------------------------------------------------------------- |
| Start server and open web app | `better` (or `better ./my-project`)                                         |
| Start server without browser  | `better serve`                                                              |
| Set up remote access          | `better up` ([Remote access](./remote-access.md))                           |
| Run in the background         | `better service install` ([Background service](./background-service.md))    |
| Update                        | `better update`                                                             |
| Reclaim database space        | `better doctor` ([Details](./background-service.md#reclaim-database-space)) |
| Uninstall                     | `better uninstall`                                                          |

If `better` reports a server is already running, connect with `better pair` or pass a separate `--base-dir`. Run `better --help` for all commands.

### Intel Macs

There is no standalone `better` binary for Intel Macs—use the desktop app, or build a server from source with `vp` ([development runbook](https://github.com/whoyoux/better-code/blob/main/docs/operations/00_development.md#first-checkout)):

```bash
git clone https://github.com/whoyoux/better-code
cd bettercode && vp i && vp run build:desktop
node apps/server/dist/bin.mjs
```

## Desktop app

Download from [GitHub Releases](https://github.com/whoyoux/better-code/releases) or install via a package manager:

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

## Mobile app

Install from the [App Store](https://apps.apple.com/us/app/better-code-remote-claude-more/id6787819824) or [Google Play](https://play.google.com/store/apps/details?id=dev.whxx.bettercode) (QR codes are also in **Settings → About → Mobile app**). The mobile app connects to a server on another machine via [remote access](./remote-access.md).

- Store builds work with both Stable and Nightly servers. Optional Android beta APKs are under [Android beta releases](https://github.com/whoyoux/better-code/releases?q=android-beta-).
- If the mobile app crashes on launch, open **Settings → Diagnostics** on the next launch to copy recent startup crash reports.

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

If a working CLI times out during Better Code's readiness check, increase its probe deadline (in milliseconds) in the server's environment (or systemd override / `service.env`) and restart:

```bash
BETTERCODE_CODEX_PROBE_TIMEOUT_MS=60000 BETTERCODE_CLAUDE_PROBE_TIMEOUT_MS=60000 better serve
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
- [Remote access](./remote-access.md): connect from another device.
- [Updating Better Code](./updating.md): keep apps, servers, and providers up to date.
