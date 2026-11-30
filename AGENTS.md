# Cription Router Agent Guide

Cription Router is a fork of CLIProxyAPI for people who use several AI
subscriptions. Connect Claude Code, Codex, and other subscription accounts
through OAuth, then choose how the router uses those accounts. The project
has two parts: a smaller backend focused on subscription routing and a
rebuilt management UI for accounts, quota, and routing settings.

Read this file fully. It describes what the fork is meant to become. Use
the sources below to see what the inherited code already supports.

| Source | Load when |
|---|---|
| `config.example.yaml` | You need to know what can be configured today |
| `internal/auth/` and `sdk/auth/` | You are looking at provider login or credentials |
| `sdk/cliproxy/auth/` | You are looking at account selection, priority, balancing, or quota |
| `internal/api/` and `internal/managementasset/` | You are looking at the management API or how the existing panel is served |

---

## 1. Where you are

The starting point is CLIProxyAPI's Go server. It already has OAuth flows
for Claude Code and Codex, and the credential scheduler already supports
priority, round-robin, weighted round-robin, and fill-first selection.
There is also code for observing quota signals from provider responses.
These are the pieces to understand before changing how accounts are managed
or how traffic is distributed.

The management page is currently served from a released asset maintained
by the upstream CLIProxyAPI Management Center. The replacement frontend
is part of this project's scope.

```text
cmd/server/                  Server and CLI login entry point
internal/auth/               Provider authentication
sdk/cliproxy/auth/           Account selection, scheduling, and quota
internal/runtime/executor/   Provider request execution
internal/api/                Proxy and management endpoints
internal/managementasset/    Inherited management panel asset
```

---

## 2. The backend

**OAuth subscription accounts are the main workflow.** A user may have one
Claude Code account and two Codex accounts, or several subscriptions from
the same provider. Each connected account should be manageable on its own.
The user should be able to see which account is available, reconnect one
when its login needs attention, and decide which accounts can receive
traffic.

### What to simplify

CLIProxyAPI has a wider scope than Cription Router. It supports configuring
upstream provider API keys and integrations for use cases beyond
subscription routing. Review those pieces against what the fork needs.
Follow the account from login through request execution before removing
an inherited option. That makes it possible to cut unused configuration
and integrations while keeping the code the subscription flows depend on.

An upstream API key configures access to a model provider. A client
credential controls access to the router itself. Keep that distinction
clear when deciding what belongs in the backend and in the settings UI.

---

## 3. Subscription routing

**Users decide how their subscriptions are used.** Some users want a primary
account and a backup. Others want all their accounts in use so the load is
spread across the subscriptions they pay for.

| Control | What it should let the user do |
|---|---|
| **Priority** | Prefer one account or group of accounts and use lower-priority accounts when the preferred ones cannot serve traffic |
| **Use multiple accounts** | Keep several eligible subscriptions in use at the same time |
| **Load balancing** | Spread traffic across accounts and control how much of it each account gets |
| **Quota reset rules** | Give an account a greater share of traffic when it has quota left and its window is close to resetting |

### How the settings fit together

Priority answers which account to prefer. Load balancing answers how to
divide traffic among accounts in use. A quota rule lets the user change
that distribution based on when quota resets. For example, if two accounts
are in use and one has quota left that resets in 20 minutes, a rule could
send it more traffic for the rest of that window.

An account still needs to be able to serve the request. The reset rule
depends on quota information from the provider, which may be unavailable
or may describe more than one window. When settings interact, make it clear
which one takes effect and why.

---

## 4. Frontend UI work

**Redesign the management UI around the work users come there to do.**
The main flow is to connect accounts, see whether they are ready to use,
then choose how to route traffic. Rework the layout, navigation, and
settings around that flow.

- **Accounts.** Make it easy to connect several subscriptions, tell them
  apart, reconnect them, and choose which ones are active.
- **Routing.** Give users direct controls for account priority, simultaneous
  use, load balancing, and quota rules. Show what the current settings
  mean in practice.
- **Quota.** Show the available quota information and reset times by
  account. Make it clear when the provider has not supplied that information.
- **Other settings.** Keep the controls people need to run the router.
  Remove inherited screens and settings that no longer have a purpose
  in the fork.

---

## 5. Working guidelines

1. **Start with the inherited behaviour.** Find what CLIProxyAPI already
   supports before adding a second way to do it.
2. **Trace what you remove.** Check which settings, routes, and account
   flows depend on a feature before taking it out.
3. **Check the whole workflow.** When changing a setting, follow it from
   the management UI or API through to the request routing it controls.
