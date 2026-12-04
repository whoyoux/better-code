# Running Nowo Code in the background

Run Nowo Code as a background user service on Linux, macOS, or Windows so your host stays reachable without keeping a terminal open.

## Manage the service

Install the `nowo` CLI first ([Command line](./install.md#command-line)), then run these commands on the host machine:

| Task                                    | Command                                                             |
| --------------------------------------- | ------------------------------------------------------------------- |
| Set up access from other devices        | `nowo up`                                                           |
| Check how other devices reach it        | `nowo status`                                                       |
| Install and start (or repair)           | `nowo service install`                                              |
| Check status and log path               | `nowo service status`                                               |
| Update to a newer release               | `nowo update`                                                       |
| Restart                                 | `nowo service restart`                                              |
| Stop and remove from startup            | `nowo service uninstall`                                            |
| Remove service, launcher, and downloads | `nowo uninstall` (keeps `~/.nowocodexd/userdata` and `service.env`) |

- Pairing codes are never written to logs; run `nowo pair` or `nowo up` on the host to connect a device.
- `nowo update` asks before restarting (pass `--yes` in scripts). Pin a version with `nowo update 0.0.42`, switch tracks with `--channel nightly`, or downgrade with `--allow-downgrade`.

## Local network access

New services bind to localhost only. Run `nowo up --lan` (sets `NOWOCODEXD_LAN=true` in `service.env`) to listen on LAN and Tailscale addresses for direct desktop/mobile connections, or `nowo up --no-lan` to disable it. Anyone on that network can reach the port (gated by pairing). `NOWOCODEXD_HOST` overrides `NOWOCODEXD_LAN`. Hosted `app.nowocodexd.invalid` always uses Nowo Connect.

## Configure the service environment

Add `KEY=VALUE` entries to `service.env` in your Nowo home directory (`~/.nowocodexd/service.env` by default). Values are literal (quote spaces or `#`; no shell expansion) and survive installs and updates.

```dotenv
NOWOCODEXD_PORT=3773
NOWOCODEXD_HOST=127.0.0.1
```

- `PATH`, `NOWOCODEXD_HOME`, `NOWO_BOOT_SERVICE_UNIT`, and `NOWO_SERVICE_LAUNCHER_CONTEXT` cannot be overridden here.
- Run `nowo service restart` after editing (and `chmod 600 ~/.nowocodexd/service.env` if it holds secrets).

## Platform support

- **Linux**: Requires systemd user services with lingering enabled so Nowo Code starts at boot and survives logout.
- **macOS**: Starts at login, stops at logout. Keep the Mac logged in and awake for unattended access. If agents can't read Desktop/Documents/Downloads, grant Full Disk Access to the `nowo` path in `~/Library/LaunchAgents/dev.whxx.nowocodexd.service.plist`.
- **Windows**: Runs windowless via Task Scheduler (`nowocodexd-<domain>-<user>`) while signed in and auto-restarts on exit. Lock the screen instead of signing out for unattended access.

> Note: Signing out of Nowo Connect does not stop or uninstall the background service.

## Keep the server responsive under memory pressure (Linux)

On Linux, agents run at lower priority than the server, but heavy memory use can still trigger the OOM killer. Run as your normal user:

```sh
nowo service protect
```

It previews system changes, asks for confirmation and `sudo`, and optionally protects Tailscale and SSH too. Run `nowo service restart` for OOM-killer protection to take effect, or `nowo service protect --undo` to remove it.

When the host is in trouble, the sidebar (or a pill at the bottom of the thread
list on mobile) says so: **Memory is slowing agents down** (this can happen before
memory runs out), **Almost out of disk space** (where Nowo Code keeps its data and
worktrees), or **Machine overloaded** (work waiting for a CPU or for the disk).
A machine that is merely busy shows nothing. With several machines in trouble,
one notice covers them all. On Linux the warning names the agents using the most
memory or CPU, and you can force stop one there to free the machine for the
rest. Their threads also show a warning icon in the thread list.

You can hide the notice until the problem clears, for an hour, or until tomorrow
(on mobile, swipe the pill away to hide it until the problem clears). Hiding
lasts only on that device, and a different problem always shows. A notice hidden
until the problem clears also shows again if the problem comes back later, or if
no device was connected to that machine for a while. The thread warning icons
stay. A machine running an older Nowo
Code can't tell when a problem clears, so there only the timed choices are
offered and a swipe hides the pill for an hour.

## Troubleshooting

Run `nowo service status` on the host to see the log path and health checks:

| Status                                 | Fix                                                                                                                                               |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `linger-disabled`                      | Run `sudo loginctl enable-linger "$(id -un)"` (or `ssh -t your-server '...'`), then retry setup as your normal user. Never run Nowo Code as root. |
| `linger-unavailable`                   | Check `loginctl show-user "$(id -un)" --property=Linger` and verify `systemd-logind`.                                                             |
| `user-manager-unavailable`             | Run `systemctl --user status` in a login session to verify systemd user support.                                                                  |
| `service-disabled` / `service-stopped` | Check the log and `systemctl --user status nowocodexd.service`, then run `nowo service install`.                                                  |
| `restart-pending`                      | Run `nowo service restart` to switch to the newly installed version.                                                                              |

For Nowo Connect issues, see [Nowo Connect troubleshooting](./nowo-connect-troubleshooting.md).

## Reclaim database space

Nowo Code automatically prunes old internal history while keeping conversations. Older databases that still hold freed space show a **Reclaim** button in **Settings → Maintenance** when at least 1 GiB is reclaimable (pauses the server/agents during repair).

For manually started servers (or CLI use), stop any hand-started server or desktop app and run:

```sh
nowo doctor          # Interactive repair (auto-stops/restarts a background service)
nowo doctor --dry-run
nowo doctor --fix    # Non-interactive recommended repairs
```

- Needs free disk space of ~2× active data size (in `TMPDIR`/`/var/tmp` and beside the database). Large databases can take over an hour.
- `nowo doctor` optionally offers to remove the legacy pre-0.1.0 `state.sqlite` backup only when all active projects and threads exist in the current database (`--fix` never deletes it automatically).
