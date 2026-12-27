<p align="center">
    <a href="https://openabcode.com">
    <img alt="openabcode logo" src="./logo.svg" width="128">
  </a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@openabcode/coding-agent"><img alt="npm" src="https://img.shields.io/npm/v/@openabcode/coding-agent?style=flat-square" /></a>
</p>

**OpenABCode** is an open-source AI coding agent for the terminal that routes each task to the best-fit model, so you get better code at a lower cost than sending everything to one model:

- Google ecosystem development tasks are routed to Gemini.

- Code review and testing are routed to ChatGPT.

- All other development tasks are routed to Claude.

<p align="center">
  <a href="https://openabcode.com">
    <img src="./assets/routing-flow.svg" width="900">
  </a>
</p>

To learn more about OpenABCode:

* [Visit openabcode.com](https://openabcode.com), the project website
* [Read the documentation](https://openabcode.com/docs)

OpenABCode is created and maintained by **Yuanrui Liang** ([About](https://openabcode.com/about/)).

## Quick Start

Install with the hosted installer:

```bash
curl -fsSL https://openabcode.com/install.sh | sh
```

Or use a package manager:

```bash
npm install -g @openabcode/coding-agent --ignore-scripts
bun install -g @openabcode/coding-agent
brew install matrixmapai/tap/openabcode
```

Then start OpenABCode:

```bash
openabcode
```

To set up Route mode:

1. Run `/login` and configure the providers you want to use.
2. Run `/route` to open the unified Route configuration dashboard (or run `/route on` directly).
   - Unconfigured family slots (**Claude**, **ChatGPT**, **Gemini**) and the **Classifier model** show suggested models when available. They are saved once you confirm them while enabling Route, or when you pick a model yourself.
   - Select any family row or **Classifier model** in `/route` to customize the bound model, then select `on` to enable automatic routing.
   - When you enable Route, OpenABCode lists the models it is about to use if any of them is still a suggestion, and sends one test request to the classifier. If the classifier does not answer, Route stays off and the error is shown.

When Route is on, the footer shows the configured execution models, or `Route inactive` with the reason when Route cannot route (for example, fewer than two usable model families). Route works as long as at least two model families are configured — with a family missing, routing degrades to the available ones. If the classifier fails on a prompt, a warning is shown and the prompt runs on the previous family. Every completed routing decision is stored in the session JSONL for audit, and manually overriding a routed model is recorded as veto feedback.

For Route decisions that go through the OpenABCode Gateway, the prompt being routed (first 2,000 characters, common credential formats removed) and the routing decision are shared with OpenABCode to improve routing. File contents, tool output and model responses are never included. Turn this off with `/privacy off`; details are in the [privacy policy](https://openabcode.com/privacy).

## Customizing Route Rules

Route rules, heuristic keywords, file extension mappings, project markers, and the default provider can all be customized in `~/.openabcode/agent/settings.json` (global) or `.openabcode/settings.json` (project-level). When a field is set, it fully replaces the corresponding built-in default.

`rules` are the instructions the classifier model follows. `keywords`, `fileExtensions` and `projectMarkers` never pick a family on their own: when they point to a different family than the current one, they make Route ask the classifier again.

```json
{
  "router": {
    "rules": {
      "openai": "Test and automation — algorithms, code review, testing, data analysis, scripting",
      "google": "Google ecosystem — Android, Flutter, Firebase, Google Cloud",
      "anthropic": "General development — all code writing, editing, debugging, architecture, UI"
    },
    "keywords": {
      "openai": ["algorithm", "unit test", "benchmark", "data analysis", "pipeline"],
      "google": ["android", "flutter", "dart", "firebase", "gcp"],
      "anthropic": ["refactor", "debug", "architecture", "migration"]
    },
    "fileExtensions": {
      ".dart": "google",
      ".rs": "anthropic",
      ".ts": "anthropic",
      ".sh": "openai"
    },
    "projectMarkers": {
      "pubspec.yaml": "google",
      "cargo.toml": "anthropic",
      "package.json": "anthropic",
      "main.tf": "openai"
    },
    "defaultProvider": "anthropic"
  }
}
```

Each field is optional and independent — only configure what you want to override.

## Architecture

```text
User prompt
  -> @openabcode/coding-agent  Route configuration and model selection
  -> @openabcode/ai            Classifier and provider API requests
  -> @openabcode/agent-core    Agent loop, state, and tool execution
```

## All Packages

| Package | Description |
|---------|-------------|
| **[@openabcode/coding-agent](packages/coding-agent)** | Route-first terminal coding agent CLI |
| **[@openabcode/tui](packages/tui)** | Terminal UI renderer behind OpenABCode's interactive editor, model selectors, Route footer, and session views |
| **[@openabcode/ai](packages/ai)** | Unified multi-provider LLM API (OpenAI, Anthropic, Google, etc.) |

## Permissions & Containerization

OpenABCode does not include a built-in permission system for restricting filesystem, process, network, or credential access. By default, it runs with the permissions of the user and process that launched it.

If you need stronger boundaries, containerize or sandbox OpenABCode. See [packages/coding-agent/docs/containerization.md](packages/coding-agent/docs/containerization.md) for three patterns:

- **Gondolin extension**: keep `openabcode` and provider auth on the host while routing built-in tools and `!` commands into a local Linux micro-VM.
- **Plain Docker**: run the whole `openabcode` process in a local container for simple isolation.
- **OpenShell**: run the whole `openabcode` process in a policy-controlled sandbox.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidelines and [AGENTS.md](AGENTS.md) for project-specific rules (for both humans and agents).

## Development

```bash
npm install --ignore-scripts  # Install all dependencies without running lifecycle scripts
npm run build        # Build all packages
npm run check        # Lint, format, and type check
./test.sh            # Run tests (skips LLM-dependent tests without API keys)
./openabcode-test.sh         # Run openabcode from sources (can be run from any directory)
```

## Supply-chain hardening

We treat npm dependency changes as reviewed code changes.

- Direct external dependencies are pinned to exact versions. Internal workspace packages remain version-ranged.
- `.npmrc` sets `save-exact=true` and `min-release-age=2` to avoid same-day dependency releases during npm resolution.
- `package-lock.json` is the dependency ground truth. Pre-commit blocks accidental lockfile commits unless `OPENABCODE_ALLOW_LOCKFILE_CHANGE=1` is set.
- `npm run check` verifies pinned direct deps, native TypeScript import compatibility, and the generated coding-agent shrinkwrap.
- The published CLI package includes `packages/coding-agent/npm-shrinkwrap.json`, generated from the root lockfile, to pin transitive deps for npm users.
- Release smoke tests use `npm run release:local` to build, pack, and create isolated npm and Bun installs outside the repo before tagging a release.
- Local release installs, documented npm installs, and `openabcode update --self` use `--ignore-scripts` where supported.
- CI installs with `npm ci --ignore-scripts`, and a scheduled GitHub workflow runs `npm audit --omit=dev` plus `npm audit signatures --omit=dev`.
- Shrinkwrap generation has an explicit allowlist for dependency lifecycle scripts; new lifecycle-script deps fail checks until reviewed.

## License

Copyright (C) 2026 Yuanrui Liang and OpenABCode contributors. Licensed under AGPL-3.0.

Portions derived from [Pi](https://github.com/earendil-works/pi) remain licensed under the MIT License. See [NOTICE](NOTICE) for attribution.
