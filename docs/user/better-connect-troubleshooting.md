# Better Connect troubleshooting

A Better Connect connection passes through four stages:

1. **This device** reaches Better Connect over the internet.
2. **Better Connect** verifies your sign-in and host link.
3. **The host's tunnel** (`cloudflared`) forwards the request to the host.
4. **Better Code on the host** answers.

When a connection fails, open **Settings → Environments**, select the environment, and choose **Details**—the first failed stage identifies the cause below. On the host itself, run `better connect status` or check **Settings → Sharing & access**.

## The host's tunnel is offline

Better Connect could not reach the host's tunnel (host is asleep/offline, Better Code isn't running, or outbound port 7844 is blocked).

1. Confirm the host is awake and running Better Code.
2. Run `better connect status` on the host.
3. If the host was offline for 7+ days on an older version, start and update Better Code on the host to recreate its tunnel.

## Port 7844 is blocked on the host

`cloudflared` connects outbound to Cloudflare on **TCP and UDP port 7844** (normal web traffic still works when 7844 is blocked).

- **Tailscale exit node**: Run `tailscale set --exit-node=` on the host or allow outbound 7844 on the exit node.
- **Work VPN / firewall**: Allow outbound TCP/UDP 7844, or bypass Better Connect by adding a direct Tailscale route ([Reach one machine several ways](./remote-access.md#reach-one-machine-several-ways)).

## The tunnel works, but Better Code does not answer

The tunnel is up, but Better Code didn't respond on `127.0.0.1` (crashed, starting up, port changed, or `BETTERCODE_HOST` bound only a non-loopback IP).

Restart Better Code on the host (`better service restart` for a background service) and run `better connect status`.

## The Better Connect address does not resolve or answer

The host's Better Connect address failed DNS, TLS, connection, or timed out.

1. Confirm the host is online and run `better connect status`.
2. If only the host fails, check DNS/VPN/proxy (stale DNS caches clear in ~30 minutes).
3. If the address no longer points to this host, re-link it: toggle **Better Connect** off and on in **Settings → Sharing & access**, or run `better connect link` and restart the server.

## This device can't reach Better Connect

The issue is on the client device's network:

1. Check for captive portals or dead Wi-Fi.
2. Temporarily disable VPNs, firewalls, ad blockers, or DNS filters (on iPhone, test turning off Wi-Fi **Connectivity Assist**).
3. Try another network or add a direct Tailscale route ([Reach one machine several ways](./remote-access.md#reach-one-machine-several-ways)).

## Sign-in, account, or link problems

- **Different account**: Sign in to the same Better Connect account on both sides (on host: `better connect logout && better connect`).
- **Better Connect disabled on host**: Turn on **Settings → Sharing & access → Better Connect** or run `better connect`.
- **Link not yet applied**: Restart Better Code on the host (`better service restart` or restart desktop app).
- **Expired session**: Sign out of Better Connect and sign back in.
- **Waiting for device approval**: Approve the displayed code from an existing device or run `better auth connect-device approve <code>` on the host ([Approve new devices](./remote-access.md#approve-new-devices)).
- **Machine limit reached**: Deregister an unused host or [link a paid Better Chat account](./remote-access.md#more-machines-with-better-chat), then restart the host.

## The clock is off

Better Connect uses short-lived signed proofs. Enable automatic date and time on both the host and client device, then retry.

## The host runs an older Better Code

Update Better Code on the host machine ([Updating Better Code](./updating.md)).

## Better Connect returned an error

| Error                                            | Fix                                                                                                                           |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `environment_link_limit_exceeded` / tunnel limit | Deregister an unused host or link a paid Better Chat account, then restart the host.                                          |
| `auth_invalid` / `invalid_bearer`                | Run `better connect login` (or `better connect logout && better connect`), then restart the server.                           |
| Expired or invalid link proof                    | Sync system clock, update Better Code, and restart.                                                                           |
| HTTP 403 (unrecognized)                          | If device approval is on, update the client and approve it; otherwise check proxies/firewalls and save any Cloudflare Ray ID. |
| HTTP 408, 429, or 5xx                            | Temporary—wait a few minutes for automatic retry.                                                                             |

After fixing a permanent error, restart the host (`better service restart` or restart `better serve`). If Better Code stops when SSH disconnects, see [background-service troubleshooting](./background-service.md#troubleshooting).

## Report a problem

Open an issue on [GitHub](https://github.com/whoyoux/better-code/issues) with:

- **Copy diagnostics** from the environment's **Details**
- Output of `better connect status` on the host
- Trace ID (if shown)
- `~/.bettercode/userdata/logs/relay-client.ndjson` (tunnel tokens are already stripped)
