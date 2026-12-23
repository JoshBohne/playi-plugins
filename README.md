# Playi for Claude Code and Codex

Draw a football play in [Playi](https://www.playi.app), see the diagram in chat and review changes on the field in Chrome. Your agent can use a saved play or start from a formation, route combination or library play. Select an existing preset to review a change just for that look. PlayGent is optional.

> Draw Gun Trips Mesh. Show me the play, then change only X to a corner. Leave it unsaved.

You can also [break down one snap from film](plugins/playi/README.md#break-down-one-snap). Choose six frames, ask your agent to trace the play, then compare the draft with the clip before you save.

Use Chrome 149 or later, Node.js 20 or later with `npx`, and a Playi account.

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

Sign in to Playi in the Chrome window the plugin opens. See the [plugin guide](plugins/playi/README.md) for review, privacy and troubleshooting.

## Support

Report problems in [GitHub issues](https://github.com/JoshBohne/playi-plugins/issues). Playi's [privacy policy](https://playi.app/privacy) and [terms](https://playi.app/terms) apply to your Playi account.

## Development

This repository is a published mirror. The plugin is developed in Playi's private repository, where its tool list is generated from the web app and its tests run. Changes land there first and are published here with the source commit in each commit message.

## License

MIT for the code in this repository. The Playi name and logo are not licensed.
