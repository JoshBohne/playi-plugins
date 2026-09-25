# Playi plugin for Claude Code and Codex

Work in your Playi playbook from a coding agent. The plugin opens Playi in Google Chrome. You sign in there once. The agent then uses the tools Playi publishes through [WebMCP](https://webmachinelearning.github.io/webmcp/) to read plays, ask Playgent, and apply validated edits. Edits show up on your canvas unsaved until you approve them.

## What it contains

| Path                                                      | Purpose                                                                                                       |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `.claude-plugin/plugin.json`, `.codex-plugin/plugin.json` | Manifests for each host                                                                                       |
| `.mcp.json`, `codex.mcp.json`                             | Start the `playi` MCP server. Claude Code expands `${CLAUDE_PLUGIN_ROOT}`; Codex runs it from the plugin root |
| `mcp/playi-webmcp.mjs`                                    | Stdio bridge: runs a pinned [Playwright MCP](https://github.com/microsoft/playwright-mcp) and filters it      |
| `mcp/playwright-mcp.config.json`                          | Launches Chrome with the `WebMCP` feature enabled                                                             |
| `mcp/playi-tools.json`                                    | Playi tool list advertised before a page is open, generated from the web app                                  |
| `skills/playi-coach/SKILL.md`                             | The review-first workflow the agent follows                                                                   |

The Playi tools come from the Playi web app itself. The plugin adds no Playi API, token, or server. Every read and write runs inside your signed-in browser session, with the same account limits, conflict checks, and review dialogs as clicking in the app.

## Tools the agent sees

- `webmcp_playi_get_context`, `webmcp_playi_run_diagnostics`, `webmcp_playi_ask_playgent`, `webmcp_playi_get_edit_tools`, `webmcp_playi_apply_edits`, `webmcp_playi_open_play`, `webmcp_playi_create_play`, `webmcp_playi_save_active_play`. They work once a signed-in Playi page is open.
- `browser_navigate` (Playi hosts only), `browser_snapshot`, `browser_take_screenshot`, `browser_wait_for`, `browser_tabs`, `browser_navigate_back`, `browser_close`.

The Playi tools are listed from the start, even before Playi is open, because Codex does not refresh its tool list mid-session. Calling one before a signed-in Playi page is open returns instructions to navigate and sign in.

The bridge hides Playwright's click, type, fill, file-upload, and script tools and refuses calls to them. Text on a page (a shared play name, an uploaded document) therefore cannot steer your signed-in browser beyond the Playi tools.

## Requirements

- Google Chrome 149 or newer (WebMCP ships behind a feature flag the plugin sets)
- Node.js 20 or newer, with `npx` on your PATH
- A Playi account

## Install

Claude Code, from this repository's marketplace:

```bash
claude plugin marketplace add JoshBohne/playi-plugins
```

```bash
claude plugin install playi@playi
```

Codex:

```bash
codex plugin marketplace add JoshBohne/playi-plugins
```

```bash
codex plugin add playi@playi
```

Then ask the agent something like "Open my Playi playbook and tell me which plays beat Cover 2". Chrome opens. Sign in to Playi in that window the first time.

Google sign-in in this window is untested. Google can refuse sign-in in a browser started by automation software. If it does, sign in with email and password.

## Data and privacy

- The Chrome profile, including your Playi sign-in, lives in `${CLAUDE_PLUGIN_DATA}/chrome-profile` under Claude Code and `~/.playi/webmcp/chrome-profile` under Codex, which does not give MCP servers a plugin data directory. Using both hosts means two profiles and two sign-ins. Delete a profile folder to sign that host out.
- Screenshots and page snapshots are written to the `output` folder beside the profile.
- `webmcp_playi_ask_playgent` uses your Playi AI allowance, exactly like asking in the app.

## Local development

To work against a local Playi build, give the agent its dev URL. Loopback and `*.localhost` hosts are allowed. Add other hosts with `--allow-host <host>` in `.mcp.json`.

This plugin is developed in Playi's private repository and published to [JoshBohne/playi-plugins](https://github.com/JoshBohne/playi-plugins). `mcp/playi-tools.json` is generated from the web app's tool definitions there, so edit the tools in Playi rather than here.
