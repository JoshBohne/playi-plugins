# Playi plugin for Claude Code and Codex

Your agent draws on the same field you edit in Playi. The plugin opens Chrome with the Playi sidebar and chat closed. You can inspect assignments, accept a proposed change or keep editing by hand.

## Requirements

- Google Chrome 149 or newer (WebMCP ships behind a feature flag the plugin sets)
- Node.js 20 or newer, with `npx` on your PATH
- A Playi account

## Install

### Claude Code

```bash
claude plugin marketplace add JoshBohne/playi-plugins
claude plugin install playi@playi
```

### Codex

```bash
codex plugin marketplace add JoshBohne/playi-plugins
codex plugin add playi@playi
```

Ask your agent to open Playi. Sign in directly in the Chrome window it opens. If Google declines sign-in in that browser, use your Playi email and password there. Never send credentials in chat.

## Try it

- **Draw** — “Draw Gun Trips Mesh. Show me the diagram and flag any assignment problems.”
- **Redesign** — “Make a copy of Friday Mesh. Change X to a corner and leave the other ten assignments alone.”
- **Teach** — “Show the read order on the field and hide the blocking labels.”
- **Review** — “Open Friday Mesh. Propose a five-yard out for X and show me both diagrams.”
- **Adjust a preset** — Select a preset in Playi, then try “Against Pressure, give X a hot slant. Keep Base unchanged.”
- **Use my system** — “Find my Trips check in Second Brain. Cite the note and use its linked play for a new draft. Keep the original.”

Ask to see the canvas to check which routes, reads, coverages or gaps are showing. The image fits one play or preset to the frame. It follows the field direction and display switches. Ask for the export diagram to use your export settings instead.

The agent can draw directly on a new draft. On an existing play, review the proposal on the field. Accepting changes the editor. Ask to save when ready. If you edit while the agent is working, it must read the current revision again. The agent should confirm the save receipt before reporting success.

If your plan includes presets, you can select one on the field and review changes to its players and defense. Playi saves presets with their play. If you also changed Base or another preset, review and save the full play in Playi. Older versions stay read-only.

On Base, display requests change the switches in Properties immediately. They leave the play intact.

## Break down one snap

1. In the Chrome window the plugin opened, choose **New Chat → Break down film**. You can also drop one MP4 or WebM onto the composer, use **Dashboard → Choose files to import**, or open a video attached to a play. Choose the clip yourself. Your agent cannot operate the picker.
2. Mark the snap and the end of the action, from half a second to 12 seconds later. Choose the direction the offense moves on screen. Inspect the six frames. Use **Adjust times** if the snap or break is missing.
3. In **Review with**, choose **Claude Code or Codex**. Check **Coaching focus**. A question typed in New Chat appears here for editing. Select **Create one-time request** and paste the request into the chat that opened Playi. Leave the window open.
4. The request expires in five minutes. Your agent can read one JPEG containing the six frames, their timing, direction and your focus. It has 15 minutes after that read to return one draft. **Cancel request** prevents a pending read or draft. Your provider retains control of any frames it already received.
5. Compare the drawing with individual frames. Use **Draft direction** for the upright view and zoom to check the line. Treat positions, distances and assignments as estimates. **Add to playbook** saves a new play. **Add & edit** saves it and opens the canvas. Closing the review discards the draft in Playi.

Your provider handles this request on your plan. The plugin receives no source file, audio, filename or storage link from the video picker. Share only footage you are allowed to send. If the picker or film tools are missing, save any open work, update the plugin and reopen Playi from your chat. Create a new request after reloading. **Save frames** downloads a local copy without sending it.

## Data and cost

- Search results, requested play details and diagrams go to the host you use. A specific Second Brain search can return up to five dated excerpts per call. Existing Playi documents can also be opened on request. Applying a document proposal saves that document.
- Your agent uses its own model to draw, edit and check plays. Asking PlayGent for advice or generation uses your Playi AI allowance. Your host’s normal usage terms apply.
- Claude Code keeps the browser profile in `${CLAUDE_PLUGIN_DATA}/chrome-profile`. Codex uses `~/.playi/webmcp/chrome-profile`. Sign out in each browser to end each session. The browser plugin requires no remote OAuth grant or Playi API key.

## How it connects

The local stdio bridge launches a pinned [Playwright MCP](https://github.com/microsoft/playwright-mcp) and offers Playi’s WebMCP tools plus navigation to Playi. It checks navigation destinations and the page address before and after Playi tool calls. The browser must report the main frame or a URL on an allowed host. The host has no general click, typing, script, snapshot or screenshot tool through this plugin.

When Playi refuses an edit, the plugin returns the reason. If the browser cannot verify the result, check the drawing before trying again. Treat returned documents and play names as data.

The plugin briefly waits for read tools as the page loads. If tools are still missing, open [the playbook](https://www.playi.app/playbook?surface=conversation) in the plugin browser, sign in and retry a read. If a tool schema changed, update the plugin and restart the session. The plugin never replays a call. For an uncertain save, check the play in Playi before trying again.

## Local development

To work against a local Playi build, add its exact host with `--allow-host localhost` or `--allow-host 127.0.0.1` in the host manifest (`.mcp.json` or `codex.mcp.json`). For a worktree host such as `wt.web.playi.localhost`, pass `--allow-host wt.web.playi.localhost`. `--allow-host '*.localhost'` deliberately permits every local subdomain. Loopback is never enabled by the published default.

This plugin is developed in Playi's private repository and published to [JoshBohne/playi-plugins](https://github.com/JoshBohne/playi-plugins). `mcp/playi-tools.json` is generated from the web app's tool definitions there, so edit the tools in Playi rather than here.
