# Playi plugins

Plugins that let coding agents work in [Playi](https://playi.app), the AI agent for football coaches.

| Plugin                    | Hosts              | What it does                                                                                                                                                |
| ------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`playi`](plugins/playi/) | Claude Code, Codex | Opens Playi in Chrome and gives the agent Playi's own play tools: read the playbook, generate plays with PlayGent, review and edit them on the canvas, save |

## Install

Claude Code:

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

Requirements, privacy details, and how the plugin keeps the agent inside Playi's validated tools are in the [plugin README](plugins/playi/README.md).

## Support

Report problems in [GitHub issues](https://github.com/JoshBohne/playi-plugins/issues). Playi's [privacy policy](https://playi.app/privacy) and [terms](https://playi.app/terms) apply to your Playi account.

## Development

This repository is a published mirror. The plugin is developed in Playi's private repository, where its tool list is generated from the web app and its tests run. Changes land there first and are published here with the source commit in each commit message.

## License

MIT for the code in this repository. The Playi name and logo are not licensed.
