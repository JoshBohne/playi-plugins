# Playi plugin for Claude Code and Codex

Ask your agent to open a play and change one assignment. The plugin opens your playbook in Chrome with Playi’s chat and navigation closed. Review the change on the field, then ask the agent to save. Your agent can analyze plays and draw directly without spending Playi AI allowance.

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

- `webmcp_playi_get_context`, `webmcp_playi_run_diagnostics`, `webmcp_playi_ask_playgent`, `webmcp_playi_get_edit_tools`, `webmcp_playi_apply_edits`, `webmcp_playi_open_play`, `webmcp_playi_create_play`, `webmcp_playi_generate_play`, `webmcp_playi_resolve_generated_draft`, `webmcp_playi_save_active_play`. They work once a signed-in Playi page is open.
- `webmcp_playi_search_assets`, `webmcp_playi_open_asset`, `webmcp_playi_open_workspace`, `webmcp_playi_read_active_asset`, `webmcp_playi_propose_asset_edits` extend the same browser session to the Library and coaching documents. Reads include a revision and the clicked section or call id; proposals reject stale revisions and never save by themselves.
- `browser_navigate` (the Playi site by default). The browser stays visible so the coach can inspect the canvas directly.

The Playi tools are listed from the start, even before Playi is open, because Codex does not refresh its tool list mid-session. Calling one before a signed-in Playi page is open returns instructions to navigate and sign in.

The bridge hides Playwright's click, type, fill, file-upload, script, snapshot, screenshot, wait, and tab-navigation tools and refuses calls to them. It checks the current page address before and after calls and refuses page tools whose schema differs from the plugin manifest. Text on a page (a shared play name, an uploaded document) therefore cannot steer your signed-in browser beyond the Playi tools.

## Conversation workspace

Open Playi with `?surface=conversation` for compact workspace chrome and closed navigation/chat. The same mode works across the Library and document editors. Library search covers all existing asset families; structured edits currently support call sheets, installs, practice plans, and game plans. Workspace navigation also opens Second Brain, Coach DNA, schedule, team, and concepts through their existing access gates.

The browser bridge is distinct from OpenAI's native MCP Apps extensions. Native sidebar/panel resources, composer mentions, multiplayer drafts, and anchored comment threads require additional server work and are not provided by this plugin version. Uploaded assets still use their Library viewer.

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

Then ask the agent something like "Use Playi to draw a Trips Right Mesh play against Cover 2 and show me the canvas." Chrome opens. Sign in to Playi in that window the first time.

Google sign-in in this window is untested. Google can refuse sign-in in a browser started by automation software. If it does, sign in with email and password.

## Data and privacy

- The Chrome profile, including your Playi sign-in, lives in `${CLAUDE_PLUGIN_DATA}/chrome-profile` under Claude Code and `~/.playi/webmcp/chrome-profile` under Codex, which does not give MCP servers a plugin data directory. Using both hosts means two profiles and two sign-ins. Delete a profile folder to sign that host out.
- Playi changes appear in the Chrome window for the coach's review.
- `webmcp_playi_ask_playgent` and `webmcp_playi_generate_play` use your Playi AI allowance, exactly like asking in the app.

## Local development

To work against a local Playi build, add its exact host with `--allow-host localhost` or `--allow-host 127.0.0.1` in `.mcp.json`. For a worktree host such as `wt.web.playi.localhost`, pass `--allow-host wt.web.playi.localhost`; `--allow-host '*.localhost'` deliberately permits every local subdomain. Loopback is never enabled by the published default.

This plugin is developed in Playi's private repository and published to [JoshBohne/playi-plugins](https://github.com/JoshBohne/playi-plugins). `mcp/playi-tools.json` is generated from the web app's tool definitions there, so edit the tools in Playi rather than here.
