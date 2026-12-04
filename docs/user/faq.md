# FAQ

## Is Better Code a harness?

No. A harness turns an LLM into an agent (tools, execution loop, and results)—like Claude Code's Agent SDK or Codex App Server. Better Code drives those harnesses through one fast interface; it does not work without at least one installed agent.

Bring your own: Claude Code, Codex, Grok Build, OpenCode, Google Antigravity, Kiro, Pi, Muse Code, fx, or any [ACP agent](./providers-acp.md). See [Provider setup](./install.md#providers).

## Why use Better Code instead of Claude Code or the Codex app?

- **Bring your own subscription**: Use Claude, Codex, and every other agent you already have installed in one place.
- **Remote-first**: Run `better up` on any box and drive it from anywhere.
- **Native mobile app**: Approve steps, review PRs, and steer threads from iOS and Android.
- **Open source (MIT)**: Fork the source code under your own branding if you ever want something different.

## Can I use Better Code with my Claude Code subscription?

Yes.

## How much does Better Code cost?

Nothing. You pay your own model/agent providers. Better Connect is free for up to 3 connected host machines per account (phones and browsers don't count). You can also self-host or use LAN/Tailscale.

## Can I fork or redistribute Better Code?

Yes, for the source code. The [MIT License](https://github.com/whoyoux/better-code/blob/main/LICENSE) covers source code only—not Better Code's trademarks, name, wordmark, logos, or icons. Any public fork or build must use its own branding and clearly state that it is unofficial and not affiliated with whoyoux See [TRADEMARK.md](https://github.com/whoyoux/better-code/blob/main/TRADEMARK.md).

## Can I connect more than 3 machines with Better Connect?

Yes. Link a paid Better Chat account from your account menu → **Better Chat → Link Better Chat**: Better Chat Pro raises the limit to 10 machines, and Premier raises it to 100. See [More machines with Better Chat](./remote-access.md#more-machines-with-better-chat).

## Why is my Claude 5-hour limit draining so fast?

Since v0.1.7, Claude in Better Code drains your 5-hour limit at the same rate as Claude Code directly (an earlier Anthropic Agent SDK discrepancy has been resolved). If you still see it, [update Better Code](./updating.md) on the machine running your agents.

## How do I use Better Code remotely?

Your agents run wherever the Better Code server runs (desktop, server, or VPS). Run `better up` on that machine and connect via Better Connect, LAN, Tailscale, or [app.bettercode.invalid](https://app.bettercode.invalid). See [Remote access](./remote-access.md).

## How do I use Better Code on my phone?

Install the [iOS](https://apps.apple.com/us/app/better-code-remote-claude-more/id6787819824) or [Android](https://play.google.com/store/apps/details?id=dev.whxx.bettercode) app and connect it to your computer with Better Connect or a pairing link. The phone is a remote control—your host computer runs the agents and must stay on. See [Mobile app](./install.md#mobile-app) and [Remote access](./remote-access.md).

## Why does Better Connect keep disconnecting?

Open **Settings → Environments**, select the machine, and choose **Details**—the first failed check identifies the cause. See [Better Connect troubleshooting](./better-connect-troubleshooting.md). Tailscale also works great as a direct fallback.

## Will I get banned for using my subscription?

No. Better Code stays within the TOS of Claude Code, Codex, Google Antigravity, Grok Build, and official ACP bindings.

## Can I add a bunch of accounts for one provider?

Better Code intentionally does not include an automatic multi-account switcher to avoid risking provider TOS bans. Adding a separate work/personal account is supported ([Codex](./providers-codex.md#use-multiple-accounts), [Claude](./providers-claude.md#multiple-accounts-and-presets)). For larger pools managed externally (e.g. via [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)), Better Code can display pooled limits under Usage ([Connect a hub](./usage.md#connect-a-cliproxyapi-hub)).

## Can I use an API key or OpenRouter instead of a subscription?

Yes. Add another provider instance in **Settings → Providers** with its own environment variables and endpoint (your subscription setup stays untouched). See [OpenRouter for Claude](./providers-claude.md#openrouter-and-local-routers) and [Providers](./install.md#providers).

## Does Better Code support local models?

No. Better Code focuses on frontier coding agents.

## Does my code go to Better servers?

No. Code and prompts go directly from your machine to your chosen provider. With Better Connect, traffic travels over a Cloudflare tunnel (`cloudflared` on your machine); Better's relay coordinates the link without proxying your HTTP/WebSocket sessions.

Better Code sends basic product usage events (provider, model, token totals—no prompts or file contents). Disable with `BETTERCODE_TELEMETRY_ENABLED=false` or `DO_NOT_TRACK=1`. See [Product usage data](./telemetry.md).

## Worktrees are eating my disk. How do I clean them up?

Enable automatic cleanup or run **Delete now** in **Settings → Worktrees → Cleanup**. See [Storage cleanup](./project-settings.md#storage-cleanup).

## Is there voice input?

Yes—on-device speech on iOS, Android, and macOS 26+ desktop, or via a paired environment on web/desktop/mobile. See [Voice input](./voice-input.md).

## Does it work on Windows, Mac, and Linux?

Yes, all three (desktop app and CLI). Note: there is no standalone `better` binary for Intel Macs (use the desktop app there), and Windows users can also run agents inside WSL. See [Install](./install.md).

## Why is my provider not showing up?

Usually the provider CLI is not installed, not signed in, or not on the `PATH` of the **server machine** (especially with version managers). Authenticate on the server machine first (e.g. `codex login` or `claude auth login`) and set **Binary path** in **Settings → Providers** if needed.
