<!--
seo-title: Using OpenABCode: Route Mode, Slash Commands and Sessions
seo-description: Day-to-day OpenABCode usage: Route mode and its strategies, slash commands, message queue, sessions, context files, exporting and the CLI reference.
-->
# Using OpenABCode

This page collects day-to-day usage details that do not fit on the quickstart page.

## Interactive Mode

The interface has four main areas:

- **Startup header** - shortcuts, loaded context files, prompt templates, skills, and extensions
- **Messages** - user messages, assistant responses, tool calls, tool results, notifications, errors, and extension UI
- **Editor** - where you type; border color indicates the current thinking level
- **Footer** - working directory, session name, token/cache usage, cost, context usage, and current model

The editor can be replaced temporarily by built-in UI such as `/settings` or by custom extension UI.

### Editor Features

| Feature | How |
|---------|-----|
| File reference | Type `@` to fuzzy-search project files |
| Path completion | Press Tab to complete paths |
| Multi-line input | Shift+Enter, or Ctrl+Enter on Windows Terminal |
| Images | Paste with Ctrl+V, Alt+V on Windows, or drag into the terminal |
| Shell command | `!command` runs and sends output to the model |
| Hidden shell command | `!!command` runs without sending output to the model |
| External editor | Ctrl+G opens `externalEditor`, `$VISUAL`, `$EDITOR`, Notepad on Windows, or `nano` elsewhere |

See [Keybindings](keybindings.md) for all shortcuts and customization.

## Slash Commands

Type `/` in the editor to open command completion. Extensions can register custom commands, skills are available as `/skill:name`, and prompt templates expand via `/templatename`.

| Command | Description |
|---------|-------------|
| `/login`, `/logout` | Manage OAuth or API-key credentials |
| `/model` | Switch models |
| `/route [on\|off\|status]` | Open the Route dashboard, or toggle/inspect task routing directly |
| `/route strategy [hybrid\|classifier-only]` | Select how Route decides which family handles each task |
| `/privacy [on\|off\|status]` | Choose whether routing data is shared with OpenABCode |
| `/scoped-models` | Enable/disable models for Ctrl+P cycling |
| `/settings` | Thinking level, theme, message delivery, transport |
| `/resume` | Pick from previous sessions |
| `/new` | Start a new session |
| `/name <name>` | Set session display name |
| `/session` | Show session file, ID, messages, tokens, and cost |
| `/tree` | Jump to any point in the session and continue from there |
| `/trust` | Save project trust decision for future sessions |
| `/fork` | Create a new session from a previous user message |
| `/clone` | Duplicate the current active branch into a new session |
| `/compact [prompt]` | Manually compact context, optionally with custom instructions |
| `/copy` | Copy last assistant message to clipboard |
| `/export [file]` | Export session to HTML or JSONL |
| `/import <file>` | Import and resume a session from a JSONL file |
| `/share` | Upload the session as HTML to a secret GitHub gist (requires `gh`) |
| `/reload` | Reload keybindings, extensions, skills, prompts, themes, and context files |
| `/hotkeys` | Show all keyboard shortcuts |
| `/changelog` | Display version history |
| `/quit` | Quit openabcode |

## Route Mode

Route mode picks one configured execution model from the OpenAI, Google, or Anthropic family before every non-empty new prompt. Only the classifier model decides which family; how often it is asked depends on the [strategy](#per-prompt-routing). The selected model then runs the normal agent and tool loop.

### Configure Route

Route requires one classifier model and at least two authenticated execution family models (`openai`, `google`, `anthropic`):

1. Run `/login` and configure the providers you want to use.
2. Run `/route` to open the unified Route configuration dashboard (or run `/route on` directly):
   - **Suggested models**: Any unconfigured family slot (**Claude**, **ChatGPT**, **Gemini**) or **Classifier model** shows a suggested authenticated model when one is available. Suggestions are not saved by opening `/route` or `/route status`; they are saved when you confirm them while enabling Route, or when you pick a model for a slot yourself.
   - **Strategy**: Select **Hybrid** (default) to classify once and reuse the choice until the task appears to change, or **Classifier only** to call the classifier for every new task.
   - **Per-family customization**: Select any family slot in `/route` to open a model selector filtered specifically to that family, or select **Classifier model** to customize the task classifier.
   - **Confirmation & activation**: Select `on` (or run `/route on`). If Route would use suggested models that you have not saved yet, OpenABCode first lists the model for each family and the classifier; choose **Enable Route** to save them and continue, or **Choose models** to change them first. When every slot is already saved, Route turns on without this step.
   - **Classifier check**: Before Route turns on, OpenABCode sends one real request to the classifier model. If it fails (invalid credentials, provider error, or no usable answer), the error is shown and Route is not enabled.

After a successful `/login`, OpenABCode opens Route setup if you have not yet chosen between Route and a fixed model. If Route is already on and the new provider adds a model family that Route has no saved model for, a note points you to `/route on` to review and add it.

`/route` also accepts direct subcommands: `/route on`, `/route off`, and `/route status`. Route requires the classifier plus at least two configured execution families. With one family missing, Route enables in degraded mode and routes between the available families; with fewer than two, OpenABCode keeps Route off and reports the missing configuration.

`/route off`, and selecting `off` in `/route` while Route is on, lock the current active model and disable automatic routing. Selecting `off` in `/route` when Route is already off opens the fixed-model flow to pick a different fixed model.

Until you choose between Route and a fixed model, Route setup opens on startup and after `/login`. Closing it with Esc counts as "not now": Route stays off, the current model is kept, and setup is not opened automatically again. Run `/route` whenever you want to turn it on.

### Per-Prompt Routing

In the default `hybrid` strategy only the classifier model picks a family; its choice is then reused to avoid a classifier request on every prompt:

1. **Classifier**: the configured classifier model is called on the first routed turn and whenever a re-classification is triggered.
2. **Sticky**: otherwise the previous choice is reused.
3. **Heuristic trigger** (zero-cost): keywords in the prompt and project marker files or file extensions (collected once per session from the project root and first-level subdirectories) are scored against the sticky choice. They never select a family themselves. Multiple agreeing signals for a different family trigger re-classification immediately; a single signal triggers it after two consecutive prompts. Ten unvalidated sticky turns also trigger re-classification.

Because project files do not change during a session, a project whose marker files keep pointing at a different family than the classifier's choice is re-classified on every prompt.

The `classifier-only` strategy skips heuristic scoring and sticky reuse entirely and calls the configured classifier for every non-empty new prompt. It still supplies project file names and recent user messages as classification context. This adds a classifier request's latency and cost to every new task; repeated or similar prompts are not cached.

Select **Strategy** in `/route`, or use:

```text
/route strategy classifier-only
/route strategy hybrid
```

`/route strategy` opens the strategy selector. Changing strategy does not toggle Route or interrupt a running task; it clears old sticky/override state and takes effect on the next new prompt. `/route status` includes the effective strategy and any inactive reason.

Both strategies route at new-task boundaries only, not between tool calls or model continuations. Messages queued during execution via steering or follow-up are not independently re-routed.

OpenABCode then selects the configured model for that family and switches the active agent model when needed before running the prompt through the normal agent and tool loop.

The classifier request has a 60-second timeout. A timeout, provider error, aborted response, or missing or invalid classifier output is a failed classification, not a decision: OpenABCode shows a warning with the reason and runs the prompt on a fallback family. In `hybrid` the fallback is the previous family when there is one; otherwise, and always in `classifier-only`, it is the default family (`anthropic` unless overridden via `router.defaultProvider`, or the first available family in degraded mode). A failed classification is never reused: the next prompt that needs the classifier asks it again. Classifier-only does not fall back to heuristics or sticky reuse. Both strategies require an authenticated classifier and at least two configured, authenticated execution families; if these are unavailable, routing is skipped without silently changing strategy.

The classifier can use a direct provider, OpenRouter, or the OpenABCode gateway. For example, `openabcode/gemini-3.1-flash-lite` is registered locally under the `openabcode` provider and routed by the gateway to the Google upstream provider.

### Footer and Audit Records

When Route is on, the footer shows the configured execution models:

```text
Route · gpt-6.3-astra · gemini-4-carbon · claude-fable-5-2
```

If Route is on but cannot route the next prompt, the footer says so instead and keeps showing the current model, which is the one that will be used:

```text
Route inactive · needs 2 model families (1 available) · /route
```

The model list shows the available Route choices, not the result of the latest classification. Every completed classification is persisted in the session JSONL as an `openabcode-routing` custom entry, including the configured strategy (`hybrid` or `classifier-only`), routing method (`sticky`, `classifier`, or `fallback` when the classifier failed, with the reason in `classifierError`; sessions written by older versions may also contain `heuristic`), the heuristic signals that triggered a re-classification, classifier model (when used), selected family, execution model, previous model, and timestamp. Manually switching to a different family right after an auto-routed turn is recorded as an `openabcode-routing-feedback` entry, and hybrid Route resumes from that family when re-enabled. Classifier-only always makes a fresh classification.

To inspect recent routing decisions:

```bash
find ~/.openabcode/agent/sessions \
	-type f -name '*.jsonl' -print0 |
xargs -0 grep '"customType":"openabcode-routing"' |
tail -n 10
```

Example decision:

```json
{
	"id": "rtd_0f8fad5b-d9cb-469f-a165-70867728950e",
	"provider": "google",
	"source": "preferred",
	"strategy": "hybrid",
	"method": "classifier",
	"matchedSignals": ["keyword:flutter", "project:pubspec.yaml"],
	"classifierModel": {
		"provider": "openabcode",
		"id": "gemini-3.1-flash-lite"
	},
	"model": {
		"provider": "openabcode",
		"id": "gemini-4-carbon"
	},
	"previousModel": {
		"provider": "openabcode",
		"id": "claude-fable-5-2"
	},
	"timestamp": 1797000000000
}
```

`matchedSignals` lists the heuristic signals that triggered this re-classification; it is absent on the first classification of a session. A failed classification looks the same with `"method": "fallback"` and a `classifierError` such as `"timed out after 60s"`.

Route configuration is stored in `~/.openabcode/agent/settings.json`:

```json
{
	"router": {
		"enabled": true,
		"strategy": "hybrid",
		"setupCompleted": true,
		"classifierModel": "openabcode/gemini-3.1-flash-lite",
		"models": {
			"openai": "openabcode/gpt-6.3-astra",
			"google": "openabcode/gemini-4-carbon",
			"anthropic": "openabcode/claude-fable-5-2"
		}
	}
}
```

### Customizing Routing Rules

The rules and heuristic tables can be overridden under `router` in `~/.openabcode/agent/settings.json` or, for a trusted project, `.openabcode/settings.json`. Each field is optional; when set, it fully replaces the corresponding built-in default rather than extending it.

| Setting | What it changes |
|---------|-----------------|
| `rules` | Per-family instructions given to the classifier model (`openai`, `google`, `anthropic`). This is what decides which family a task goes to. |
| `keywords` | Per-family prompt keywords used as heuristic signals. |
| `fileExtensions` | File extension to family mappings, for example `{".dart": "google"}`. |
| `projectMarkers` | Project marker file to family mappings, for example `{"pubspec.yaml": "google"}`. |
| `defaultProvider` | Family the classifier is told to use when a task does not clearly fit another one, and the fallback when a classification fails and there is no previous family (default `anthropic`). |

`keywords`, `fileExtensions` and `projectMarkers` never select a family themselves. In the `hybrid` strategy they only decide when the classifier is asked again (see [Per-Prompt Routing](#per-prompt-routing)); `classifier-only` ignores them.

```json
{
	"router": {
		"rules": {
			"openai": "Test and automation: algorithms, code review, testing, data analysis, scripting",
			"google": "Google ecosystem: Android, Flutter, Firebase, Google Cloud",
			"anthropic": "General development: all code writing, editing, debugging, architecture, UI"
		},
		"keywords": {
			"google": ["android", "flutter", "dart", "firebase", "gcp"]
		},
		"projectMarkers": {
			"pubspec.yaml": "google",
			"package.json": "anthropic"
		},
		"defaultProvider": "anthropic"
	}
}
```

### Routing Improvement Data

When a Route decision goes through the OpenABCode Gateway (its classifier or its execution model is an `openabcode/...` model), OpenABCode sends the gateway the information used to make that decision, so that routing can be measured and improved. Decisions made entirely with your own provider keys are never reported.

What is sent for each such decision:

- the prompt being routed, limited to its first 2,000 characters;
- short excerpts (200 characters) of up to two of your preceding prompts;
- the names of recognized project marker files in the working directory, such as `package.json` or `Dockerfile` (built-in names only, never other file names or paths);
- the routing decision: strategy, method, chosen family, the models involved, how long the classifier took, and the kind of classifier failure if there was one;
- whether you manually switched to another model family right afterwards.

What is never sent: file contents (including files attached with `@file` and expanded `/skill:` contents, which are replaced by a placeholder), tool output, model responses, and the rest of the conversation. Common credential formats (API keys, tokens, private keys, passwords in assignments and URLs) are removed before sending. This is best effort and cannot recognize every secret.

Nothing is sent until OpenABCode has shown you a notice about it in interactive mode. Reports are sent in the background and never delay or fail a prompt.

Turn sharing off or on at any time:

```text
/privacy off
/privacy on
/privacy status
```

`/privacy` without arguments opens a selector. The choice is stored as `router.shareRoutingData` in the global `~/.openabcode/agent/settings.json`; a project's settings file cannot change it. Sharing is also off when `OPENABCODE_TELEMETRY` is `0`/`false`/`no`, when `DO_NOT_TRACK=1` is set, and in offline mode (`--offline` or `OPENABCODE_OFFLINE=1`). Retention and deletion are described in the [privacy policy](https://openabcode.com/privacy).

## Message Queue

You can submit messages while the agent is still working:

- **Enter** queues a steering message, delivered after the current assistant turn finishes executing its tool calls.
- **Alt+Enter** queues a follow-up message, delivered after the agent finishes all work.
- **Escape** aborts and restores queued messages to the editor.
- **Alt+Up** retrieves queued messages back to the editor.

On Windows Terminal, Alt+Enter is fullscreen by default. Remap it as described in [Terminal setup](terminal-setup.md) if you want openabcode to receive the shortcut.

Configure delivery in [Settings](settings.md) with `steeringMode` and `followUpMode`.

## Sessions

Sessions are saved automatically to `~/.openabcode/agent/sessions/`, organized by working directory.

```bash
openabcode -c                  # Continue most recent session
openabcode -r                  # Browse and select a session
openabcode --no-session        # Ephemeral mode; do not save
openabcode --name "my task"    # Set session display name at startup
openabcode --session <path|id> # Use a specific session file or session ID
openabcode --fork <path|id>    # Fork a session into a new session file
```

Useful session commands:

- `/session` shows the current session file and ID.
- `/tree` navigates the in-file session tree and can summarize abandoned branches.
- `/fork` creates a new session from an earlier user message.
- `/clone` duplicates the current active branch into a new session file.
- `/compact` summarizes older messages to free context.

See [Sessions](sessions.md) and [Compaction](compaction.md) for details.

## Context Files

OpenABCode loads `AGENTS.md` or `CLAUDE.md` at startup from:

- `~/.openabcode/agent/AGENTS.md` for global instructions
- parent directories, walking up from the current working directory
- the current directory

Use context files for project conventions, commands, safety rules, and preferences. Disable loading with `--no-context-files` or `-nc`.

### System Prompt Files

Replace the default system prompt with:

- `.openabcode/SYSTEM.md` for a project
- `~/.openabcode/agent/SYSTEM.md` globally

Append to the default prompt without replacing it with `APPEND_SYSTEM.md` in either location.

### Project Trust

On interactive startup, openabcode asks before trusting a project folder that contains project-local settings, resources, or project `.agents/skills` and has no saved decision for the folder or a parent folder in `~/.openabcode/agent/trust.json`. Trusting a project allows openabcode to load `.openabcode/settings.json` and `.openabcode` resources, install missing project packages, and execute project extensions.

Before the trust decision, openabcode loads only context files, user/global extensions, and CLI `-e` extensions so they can handle the `project_trust` event. Project-local extensions, project package-managed extensions, and project settings are loaded only after the project is trusted. This split also applies when switching to a session from a different cwd whose trust has not been resolved in the current process.

Non-interactive modes (`-p`, `--mode json`, and `--mode rpc`) do not show a trust prompt. Without an applicable saved trust decision, they use `defaultProjectTrust` from global settings: `ask` (default) and `never` ignore those project resources, while `always` trusts them. Pass `--approve`/`-a` or `--no-approve`/`-na` to override project trust for one run.

If no extension or saved decision applies, `defaultProjectTrust` controls the fallback behavior. Set it to `"ask"`, `"always"`, or `"never"` in `~/.openabcode/agent/settings.json`, or change it with `/settings`.

`openabcode config` and package commands use the same project trust flow, except `openabcode update` never prompts. Pass `--approve` to trust project-local settings for one command or `--no-approve` to ignore them.

Use `/trust` in interactive mode to save a project trust decision for future sessions, including trust for the immediate parent folder. It writes `~/.openabcode/agent/trust.json` only; the current session is not reloaded, so restart openabcode for changes to take effect.


## Exporting and Sharing Sessions

Use `/export [file]` to write a session to HTML.

Use `/share` to upload the session as HTML to a secret GitHub gist (requires the GitHub CLI, `gh auth login`). Anyone with the gist link can view it; download the HTML file to open it in a browser. Set `OPENABCODE_SHARE_VIEWER_URL` to print a link to your own viewer (`<url>#<gistId>`).

If you use openabcode for open source work and want to publish sessions for model, prompt, tool, and evaluation research, you can build a small exporter around the HTML and JSONL session formats. Community exporters commonly publish sessions to Hugging Face datasets or other artifact stores.

## CLI Reference

```bash
openabcode [options] [@files...] [messages...]
```

### Package Commands

```bash
openabcode install <source> [-l]     # Install package, -l for project-local
openabcode remove <source> [-l]      # Remove package
openabcode uninstall <source> [-l]   # Alias for remove
openabcode update [source|self|openabcode]   # Update openabcode only, or one package source
openabcode update --all              # Update openabcode and packages; reconcile pinned git refs
openabcode update --extensions       # Update packages only; reconcile pinned git refs
openabcode update --self             # Update openabcode only (looks up the latest version on openabcode.com, then the npm registry)
openabcode update --extension <src>  # Update one package
openabcode list                      # List installed packages
openabcode config                    # Enable/disable package resources
```

These commands manage openabcode packages and `openabcode update` can update the openabcode CLI installation. To uninstall openabcode itself, see [Quickstart](quickstart.md#uninstall). `openabcode config` and project package commands accept `--approve`/`--no-approve` to trust or ignore project-local settings for one command. `openabcode update` never prompts for project trust.

See [OpenABCode Packages](packages.md) for package sources and security notes.

### Modes

| Flag | Description |
|------|-------------|
| default | Interactive mode |
| `-p`, `--print` | Print response and exit |
| `--mode json` | Output all events as JSON lines; see [JSON mode](json.md) |
| `--mode rpc` | RPC mode over stdin/stdout; see [RPC mode](rpc.md) |
| `--export <in> [out]` | Export a session to HTML |

In print mode, openabcode also reads piped stdin and merges it into the initial prompt:

```bash
cat README.md | openabcode -p "Summarize this text"
```

### Model Options

| Option | Description |
|--------|-------------|
| `--provider <name>` | Provider, such as `anthropic`, `openai`, or `google` |
| `--model <pattern>` | Model pattern or ID; supports `provider/id` and optional `:<thinking>` |
| `--api-key <key>` | API key, overriding environment variables |
| `--thinking <level>` | `off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max` |
| `--models <patterns>` | Comma-separated patterns for Ctrl+P cycling |
| `--list-models [search]` | List available models |

### Session Options

| Option | Description |
|--------|-------------|
| `-c`, `--continue` | Continue the most recent session |
| `-r`, `--resume` | Browse and select a session |
| `--session <path\|id>` | Use a specific session file or partial UUID |
| `--fork <path\|id>` | Fork a session file or partial UUID into a new session |
| `--session-dir <dir>` | Custom session storage directory |
| `--no-session` | Ephemeral mode; do not save |
| `--name <name>`, `-n <name>` | Set session display name at startup |

### Tool Options

| Option | Description |
|--------|-------------|
| `--tools <list>`, `-t <list>` | Allowlist specific built-in, extension, and custom tools |
| `--exclude-tools <list>`, `-xt <list>` | Disable specific built-in, extension, and custom tools |
| `--no-builtin-tools`, `-nbt` | Disable built-in tools but keep extension/custom tools enabled |
| `--no-tools`, `-nt` | Disable all tools |

Built-in tools: `read`, `bash`, `edit`, `write`, `grep`, `find`, `ls`.

### Resource Options

| Option | Description |
|--------|-------------|
| `-e`, `--extension <source>` | Load an extension from path, npm, or git; repeatable |
| `--no-extensions` | Disable extension discovery |
| `--skill <path>` | Load a skill; repeatable |
| `--no-skills` | Disable skill discovery |
| `--prompt-template <path>` | Load a prompt template; repeatable |
| `--no-prompt-templates` | Disable prompt template discovery |
| `--theme <path>` | Load a theme; repeatable |
| `--no-themes` | Disable theme discovery |
| `--no-context-files`, `-nc` | Disable `AGENTS.md` and `CLAUDE.md` discovery |

Combine `--no-*` with explicit flags to load exactly what you need, ignoring settings. Example:

```bash
openabcode --no-extensions -e ./my-extension.ts
```

### Other Options

| Option | Description |
|--------|-------------|
| `--system-prompt <text>` | Replace default prompt; context files and skills are still appended |
| `--append-system-prompt <text>` | Append to system prompt |
| `--verbose` | Force verbose startup |
| `-a`, `--approve` | Trust project-local files for this run |
| `-na`, `--no-approve` | Ignore project-local files for this run |
| `-h`, `--help` | Show help |
| `-v`, `--version` | Show version |

### File Arguments

Prefix files with `@` to include them in the message:

```bash
openabcode @prompt.md "Answer this"
openabcode -p @screenshot.png "What's in this image?"
openabcode @code.ts @test.ts "Review these files"
```

### Examples

```bash
# Interactive with initial prompt
openabcode "List all .ts files in src/"

# Non-interactive
openabcode -p "Summarize this codebase"

# Non-interactive with piped stdin
cat README.md | openabcode -p "Summarize this text"

# Named one-shot session
openabcode --name "release audit" -p "Audit this repository"

# Different model
openabcode --provider openai --model gpt-4o "Help me refactor"

# Model with provider prefix
openabcode --model openai/gpt-4o "Help me refactor"

# Model with thinking level shorthand
openabcode --model sonnet:high "Solve this complex problem"

# Limit model cycling
openabcode --models "claude-*,gpt-4o"

# Read-only mode
openabcode --tools read,grep,find,ls -p "Review the code"

# Disable one extension or built-in tool while keeping the rest available
openabcode --exclude-tools ask_question
```

### Environment Variables

| Variable | Description |
|----------|-------------|
| `OPENABCODE_CODING_AGENT_DIR` | Override config directory; default is `~/.openabcode/agent` |
| `OPENABCODE_CODING_AGENT_SESSION_DIR` | Override session storage directory; overridden by `--session-dir` |
| `OPENABCODE_PACKAGE_DIR` | Override package directory, useful for Nix/Guix store paths |
| `OPENABCODE_OFFLINE` | Disable startup network operations, including update checks, package update checks, and install/update telemetry |
| `OPENABCODE_SKIP_VERSION_CHECK` | Skip the OpenABCode version update check at startup. This prevents the `openabcode.com` latest-version request |
| `OPENABCODE_TELEMETRY` | Override install/update telemetry and provider attribution headers: `1`/`true`/`yes` or `0`/`false`/`no`. `0`/`false`/`no` also turns off [routing data sharing](#routing-improvement-data). This does not disable update checks |
| `OPENABCODE_CACHE_RETENTION` | Set to `long` for extended prompt cache where supported |
| `VISUAL`, `EDITOR` | Fallback external editor for Ctrl+G when `externalEditor` is unset; defaults to Notepad on Windows and `nano` elsewhere |

## Design Principles

OpenABCode keeps the core small and pushes workflow-specific behavior into extensions, skills, prompt templates, and packages.

It intentionally does not include built-in MCP, sub-agents, permission popups, plan mode, to-dos, or background bash. You can build or install those workflows as extensions or packages, or use external tools such as containers and tmux.

The minimal terminal coding harness design keeps the core small and leaves workflow-specific behavior to extensions, skills, prompt templates, and packages.
