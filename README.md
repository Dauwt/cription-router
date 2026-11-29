<p align="center">
  <img src="web/public/logo.svg" width="96" alt="Cription Router logo">
</p>

<h1 align="center">Cription Router</h1>

<p align="center">
  Use all your AI subscriptions through one router on your own computer.<br>
  Connect Claude Code, Codex, xAI, Antigravity and other accounts, decide how they share the work,<br>
  and let it run quietly in the background.
</p>

---

## What it does

- **One place for all your subscriptions.** Sign in to each account once (for example, a personal and a work Claude account and two Codex seats). Your tools talk to the router, and the router picks an account for each request.
- **You choose how accounts are used.** Keep one primary account with backups, spread requests evenly, or give each account a share. Session stickiness keeps a conversation on the same account, so the provider's prompt cache keeps working.
- **Quota rules.** Send more traffic to an account while it still has quota and its window is about to reset, so quota you paid for doesn't go unused.
- **See what's happening.** Quota left and reset times for each account, a reset calendar, and request history.
- **Private by default.** Everything runs on your computer. Only programs on the same computer can reach it, and each one needs a key you create.

Cription Router is a fork of [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI), focused on subscription accounts and with a new web interface.

## Install

Pick your system and paste one command. The installer:

- downloads the latest release and checks it against the published checksums;
- installs it for your user only (no administrator rights);
- sets it to start automatically when you log in;
- opens the web interface in your browser.

### macOS and Linux

Open a terminal and run:

```sh
curl -fsSL https://raw.githubusercontent.com/Dauwt/cription-router/main/install.sh | sh
```

The program goes to `~/.local/bin/cription-router`.

On a server or any always-on Linux machine where you aren't logged in, keep it running after you log out with:

```sh
curl -fsSL https://raw.githubusercontent.com/Dauwt/cription-router/main/install.sh | sh -s -- --keep-running
```

### Windows

Open **PowerShell** (not as administrator) and run:

```powershell
irm https://raw.githubusercontent.com/Dauwt/cription-router/main/install.ps1 | iex
```

The program goes to `%LOCALAPPDATA%\Programs\Cription Router` and is added to your PATH. It runs in the background without a window.

### Docker

For a home server or NAS. Create a folder with a `.env` file that holds a password for the web interface:

```sh
mkdir cription-router && cd cription-router
echo "CRIPTION_ROUTER_PASSWORD=choose-a-long-password" > .env
curl -fsSLO https://raw.githubusercontent.com/Dauwt/cription-router/main/docker-compose.yml
docker compose up -d
```

Open `http://<server>:8317/ui/` and sign in with that password. Everything the router keeps is in `./data`.

Connecting accounts on a server works a little differently. After you sign in with a provider, the browser may land on a `localhost` address that doesn't load. Copy that address into the box Cription Router shows, and the account connects. Those files belong to the container's root user, so use `sudo` to read or back them up.

### Manual download

Download the archive for your system from [Releases](https://github.com/Dauwt/cription-router/releases/latest), unpack it, and run:

```sh
./cription-router service install
```

On Windows, keep `cription-router.exe` and `cription-routerw.exe` in the same folder and run `cription-router.exe service install`.

Files downloaded in a browser are marked as coming from the internet, and the builds aren't signed yet:

- **macOS** may say the app "can't be opened". Run `xattr -d com.apple.quarantine ./cription-router` once.
- **Windows** may show "Windows protected your PC". Choose **More info → Run anyway**, or right-click the zip before unpacking, open **Properties**, and tick **Unblock**.

The install commands above don't run into this.

## Get started

1. **Open the web interface.** The installer opens it for you. Otherwise run `cription-router open`, or go to the address it printed (usually `http://localhost:8317/ui/`). The first time, choose a password.
2. **Connect your accounts.** Go to **Accounts → Connect** and sign in with each subscription. Give each one a nickname so you can tell them apart.
3. **Choose how they're used.** On **Routing**, pick *Primary + backup*, *Spread evenly* or *Custom split*, set priorities, and add quota rules if you want them. The page explains in plain words what your settings will do.
4. **Point your tools at the router.** **Settings → Use with your tools** has copy-paste settings for Claude Code, Codex and other tools, already filled in with your router's address and key. Then use your tools as usual.

The **Overview** shows whether everything is ready, what needs attention, and when quotas reset.

## Everyday commands

You rarely need these, because the router starts on its own. They work in any terminal:

| Command | What it does |
|---|---|
| `cription-router open` | Open the web interface |
| `cription-router service status` | Show whether it's running, its address, and where its data is |
| `cription-router service restart` | Restart it |
| `cription-router service stop` | Stop it until you log in again or run `service start` |
| `cription-router service start` | Start it again |
| `cription-router version` | Show the installed version |

## Updating

Run the install command again. It replaces the program, restarts the router, and keeps your accounts and settings. The web interface tells you when a new version is out (bottom-left corner).

With Docker: `docker compose pull && docker compose up -d`.

## Uninstalling

```sh
cription-router service uninstall
```

This stops the router and removes it from start-up, but keeps your accounts and settings. To remove everything, also delete the program (see **Install** for where it is) and the data folder below.

## Where things are stored

| System | Settings, connected accounts, history and logs |
|---|---|
| Linux | `~/.config/cription-router` |
| macOS | `~/Library/Application Support/Cription Router` |
| Windows | `%APPDATA%\Cription Router` |
| Docker | `./data` next to `docker-compose.yml` |

`cription-router service status` prints the exact folder. Connected accounts are sign-in tokens, so keep this folder private and don't share it.

## Troubleshooting

**Which address is it on?** It uses port 8317 unless that port was taken on first start, in which case it picks the next free one. `cription-router service status` shows the address.

**"Nothing answers" or the page doesn't load.** Run `cription-router service restart`. If it still doesn't start, the logs explain why:

- Linux: `journalctl --user -u cription-router`
- All systems: the `accounts/logs` folder inside the data folder
- macOS: also `service.log` in the data folder

**`cription-router: command not found` (macOS/Linux).** The installer puts the program in `~/.local/bin`, which some systems don't include in your PATH. Add `export PATH="$HOME/.local/bin:$PATH"` to your shell profile (`~/.zshrc` or `~/.bashrc`), or use the full path `~/.local/bin/cription-router`.

**Linux without systemd** (for example, WSL without systemd, or Alpine). The background service needs systemd. Run `cription-router` in a terminal instead, or use Docker.

**Forgot the web interface password.** Open `config.yaml` in the data folder, delete the `secret-key` line under `management:`, and run `cription-router service restart`. The next visit asks you to choose a new password. With Docker, change `CRIPTION_ROUTER_PASSWORD` in `.env` and run `docker compose up -d`.

**An account says it needs reconnecting.** Open **Accounts**, select the account and choose **Reconnect**. Its nickname and routing settings are kept.

## A note on provider terms

Cription Router uses your own subscription accounts with the tools you already use. Each provider has its own terms for how subscriptions may be used. Check them, because you are responsible for how you use your accounts.

## Development

Building from source, project layout and contributing: see [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## License

MIT. See [LICENSE](LICENSE). Based on [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) by Router-For.ME and contributors.
