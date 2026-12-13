/**
 * Routing improvement data: what the CLI reports to the OpenABCode Gateway about Route
 * decisions so that routing can be measured and improved.
 *
 * The privacy policy (https://openabcode.com/privacy, "Routing improvement data") states exactly
 * what is sent, so the limits and the field list below must not grow without changing the policy
 * first. In short: the prompt being routed (first 2,000 characters, with common credential
 * formats removed), short excerpts of up to two preceding prompts, the names of recognized project
 * marker files, the routing decision, and a manual model switch right after it. Never file
 * contents, tool output, model responses, or the rest of the conversation.
 */

import type { ProviderChoice, RouterStrategy, RoutingMethod } from "./router.ts";
import type { SettingsManager } from "./settings-manager.ts";

export const ROUTING_DATA_PROMPT_CHARS = 2000;
export const ROUTING_DATA_CONTEXT_ITEMS = 2;
export const ROUTING_DATA_CONTEXT_CHARS = 200;
export const ROUTING_DATA_PROJECT_FILES = 50;
/** Where users can read what is collected. */
export const ROUTING_DATA_POLICY_URL = "https://openabcode.com/privacy";
/** One-paragraph description shown before collection starts and in /privacy. */
export const ROUTING_DATA_DESCRIPTION =
	"For Route decisions that go through the OpenABCode Gateway, OpenABCode receives the prompt being routed " +
	"(first 2,000 characters, common credential formats removed), short excerpts of your two previous prompts, " +
	"the names of project marker files such as package.json, the routing decision, and whether you switched " +
	"models afterwards. File contents, tool output and model responses are not included.";

const REQUEST_TIMEOUT_MS = 5000;
/** Only this much text is scanned for credentials; the prompt is cut to ROUTING_DATA_PROMPT_CHARS afterwards. */
const SCRUB_INPUT_CHARS = 8000;
const REDACTED = "[REDACTED]";

/** Token formats that are recognizable on their own. */
const SECRET_TOKEN_PATTERNS: readonly RegExp[] = [
	/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
	/\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, // JWT
	/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}/g, // OpenAI, Anthropic and similar API keys
	/\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g, // Stripe
	/\bc[ks]_[A-Za-z0-9_-]{20,}/g, // OpenABCode API keys and session tokens
	/\bgh[pousr]_[A-Za-z0-9]{20,}/g, // GitHub
	/\bgithub_pat_[A-Za-z0-9_]{20,}/g,
	/\bglpat-[A-Za-z0-9_-]{16,}/g, // GitLab
	/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, // AWS access key IDs
	/\bAIza[0-9A-Za-z_-]{30,}/g, // Google API keys
	/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, // Slack
	/\bhf_[A-Za-z0-9]{20,}/g, // Hugging Face
];
/** `Authorization: Bearer <token>` and `Basic <credentials>` values. */
const BEARER_PATTERN = /\b((?:Bearer|Basic)\s+)[A-Za-z0-9._~+/=-]{16,}/gi;
/** Credentials embedded in a URL: scheme://user:password@host. */
const URL_CREDENTIALS_PATTERN = /(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi;
/** `password = value`, `"api_key": "value"` and similar assignments; the name is kept. */
const SECRET_ASSIGNMENT_PATTERN =
	/((?:api[_-]?key|access[_-]?key|secret[_-]?key|client[_-]?secret|secret|token|passwd|password)["']?\s*[:=]\s*)(["']?)[^\s"',;]{6,}\2/gi;

/**
 * Remove common credential formats from text before it leaves the machine. This is best effort:
 * it recognizes well-known token shapes and obvious assignments, not every secret.
 */
export function scrubSecrets(text: string): string {
	let scrubbed = text;
	for (const pattern of SECRET_TOKEN_PATTERNS) scrubbed = scrubbed.replace(pattern, REDACTED);
	scrubbed = scrubbed.replace(BEARER_PATTERN, `$1${REDACTED}`);
	scrubbed = scrubbed.replace(URL_CREDENTIALS_PATTERN, `$1${REDACTED}@`);
	scrubbed = scrubbed.replace(SECRET_ASSIGNMENT_PATTERN, `$1$2${REDACTED}$2`);
	return scrubbed;
}

/**
 * Replace everything from the first `open` match through the last `closeTag` (or the end of the
 * text when the block is not closed). Deliberately greedy: removing too much is fine, leaking the
 * tail of a block whose content happens to contain the closing tag is not.
 */
function stripBlock(text: string, open: RegExp, closeTag: string, placeholder: string): string {
	const start = open.exec(text);
	if (!start) return text;
	const close = text.lastIndexOf(closeTag);
	const end = close > start.index ? close + closeTag.length : text.length;
	return text.slice(0, start.index) + placeholder + text.slice(end);
}

/**
 * Remove file and skill contents that the CLI expanded into a prompt (`@file` arguments and
 * `/skill:name` commands), keeping what the user typed around them.
 */
export function stripAttachedContent(text: string): string {
	const withoutFiles = stripBlock(text, /<file name="[^"]*">/, "</file>", "[file omitted]");
	return stripBlock(withoutFiles, /<skill name="[^"]*" location="[^"]*">/, "</skill>", "[skill omitted]");
}

/**
 * Turn prompt text into what may be reported: attached file and skill contents removed, common
 * credential formats scrubbed, and cut to `maxChars`. Scrubbing runs before the cut so that a cut
 * never exposes half a credential.
 */
export function prepareRoutingText(text: string, maxChars: number): string {
	const stripped = stripAttachedContent(text).trim();
	return scrubSecrets(stripped.slice(0, Math.max(SCRUB_INPUT_CHARS, maxChars))).slice(0, maxChars);
}

function isTruthyEnvFlag(value: string | undefined): boolean {
	if (!value) return false;
	const normalized = value.toLowerCase();
	return normalized === "1" || normalized === "true" || normalized === "yes";
}

/** Why routing data is not being shared, or undefined when the user's choices allow it. */
export type RoutingDataDisabledReason = "offline" | "env-telemetry" | "env-do-not-track" | "setting";

export function getRoutingDataDisabledReason(
	settingsManager: SettingsManager,
	env: NodeJS.ProcessEnv = process.env,
): RoutingDataDisabledReason | undefined {
	if (env.OPENABCODE_OFFLINE) return "offline";
	if (env.OPENABCODE_TELEMETRY !== undefined && !isTruthyEnvFlag(env.OPENABCODE_TELEMETRY)) return "env-telemetry";
	if (isTruthyEnvFlag(env.DO_NOT_TRACK)) return "env-do-not-track";
	if (!settingsManager.getRouterShareRoutingData()) return "setting";
	return undefined;
}

/**
 * Whether routing data may be sent. Besides the user's opt-out choices this requires that the
 * collection notice has been shown, which only interactive mode does: nothing is ever sent before
 * the user has been told.
 */
export function isRoutingDataSharingActive(
	settingsManager: SettingsManager,
	env: NodeJS.ProcessEnv = process.env,
): boolean {
	return (
		getRoutingDataDisabledReason(settingsManager, env) === undefined &&
		settingsManager.getRouterRoutingDataNoticeShown()
	);
}

interface ModelRef {
	provider: string;
	id: string;
}

export interface RoutingDecisionEvent {
	type: "decision";
	id: string;
	timestamp: number;
	strategy: RouterStrategy;
	method: RoutingMethod;
	provider: ProviderChoice;
	model: ModelRef;
	previousModel?: ModelRef;
	classifierModel?: ModelRef;
	classifierLatencyMs?: number;
	classifierError?: string;
	heuristicTriggered?: boolean;
	prompt: string;
	recentContext: string[];
	projectFiles: string[];
}

export interface RoutingVetoEvent {
	type: "veto";
	decisionId: string;
	timestamp: number;
	vetoedProvider: ProviderChoice;
	chosenProvider: ProviderChoice;
}

export type RoutingDataEvent = RoutingDecisionEvent | RoutingVetoEvent;

/** Where to send an event: the gateway the decision already went through, with the same API key. */
export interface RoutingDataDestination {
	/** Base URL of the gateway, as used for inference requests (for example https://api.openabcode.com/v1). */
	baseUrl: string;
	apiKey: string;
}

export interface RoutingDataReporterOptions {
	clientVersion: string;
	fetch?: typeof fetch;
}

/**
 * Sends routing data in the background. Reporting must never slow down or break a prompt:
 * requests are not awaited by callers, time out quickly, and every failure is dropped.
 */
export class RoutingDataReporter {
	private readonly pending = new Set<Promise<void>>();
	private readonly clientVersion: string;
	private readonly fetchImpl?: typeof fetch;

	constructor(options: RoutingDataReporterOptions) {
		this.clientVersion = options.clientVersion;
		this.fetchImpl = options.fetch;
	}

	report(destination: RoutingDataDestination, event: RoutingDataEvent): void {
		const request = this.send(destination, event)
			.catch(() => undefined)
			.finally(() => this.pending.delete(request));
		this.pending.add(request);
	}

	/** Wait for in-flight reports, up to `timeoutMs`, so a session that exits right away still delivers them. */
	async flush(timeoutMs = 2000): Promise<void> {
		if (this.pending.size === 0) return;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const timeout = new Promise<void>((resolve) => {
			timer = setTimeout(resolve, timeoutMs);
		});
		await Promise.race([Promise.allSettled([...this.pending]).then(() => undefined), timeout]);
		if (timer) clearTimeout(timer);
	}

	private async send(destination: RoutingDataDestination, event: RoutingDataEvent): Promise<void> {
		const fetchImpl = this.fetchImpl ?? globalThis.fetch;
		await fetchImpl(`${destination.baseUrl.replace(/\/+$/, "")}/routing-events`, {
			method: "POST",
			headers: {
				authorization: `Bearer ${destination.apiKey}`,
				"content-type": "application/json",
			},
			body: JSON.stringify({ client: { version: this.clientVersion, os: process.platform }, events: [event] }),
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		});
	}
}
