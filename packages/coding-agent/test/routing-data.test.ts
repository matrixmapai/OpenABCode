import { describe, expect, it, vi } from "vitest";
import { builtInProjectMarkerNames } from "../src/core/router.ts";
import {
	getRoutingDataDisabledReason,
	isRoutingDataSharingActive,
	prepareRoutingText,
	RoutingDataReporter,
	type RoutingVetoEvent,
	scrubSecrets,
	stripAttachedContent,
} from "../src/core/routing-data.ts";
import { InMemorySettingsStorage, SettingsManager } from "../src/core/settings-manager.ts";

describe("scrubSecrets", () => {
	it.each([
		["OpenAI key", "use sk-proj-abcDEF1234567890abcDEF for the call", "use [REDACTED] for the call"],
		["Anthropic key", "key sk-ant-api03-abcdefghijklmnopqrstuv", "key [REDACTED]"],
		["OpenABCode key", "ck_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG works", "[REDACTED] works"],
		["GitHub token", "ghp_abcdefghijklmnopqrstuvwxyz0123456789", "[REDACTED]"],
		["GitHub fine-grained token", "github_pat_11ABCDEFG0abcdefghijkl_mnopqrstuv", "[REDACTED]"],
		["AWS access key", "AKIAIOSFODNN7EXAMPLE in ~/.aws", "[REDACTED] in ~/.aws"],
		["Google API key", "AIzaSyA-abcdefghijklmnopqrstuvwxyz012345", "[REDACTED]"],
		["Slack token", "xoxb-1234567890-abcdefghij", "[REDACTED]"],
		["Stripe key", "sk_live_abcdefghijklmnop1234", "[REDACTED]"],
		[
			"JWT",
			"token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk",
			"token [REDACTED]",
		],
		[
			"bearer header",
			"curl -H 'Authorization: Bearer abcdefghijklmnop1234' url",
			"curl -H 'Authorization: Bearer [REDACTED]' url",
		],
		["basic auth header", "Authorization: Basic dXNlcjpwYXNzd29yZDEyMw==", "Authorization: Basic [REDACTED]"],
		[
			"URL credentials",
			"postgres://admin:hunter2pass@db.internal:5432/app",
			"postgres://[REDACTED]@db.internal:5432/app",
		],
		["password assignment", 'password = "correct-horse"', 'password = "[REDACTED]"'],
		["JSON secret", '{"api_key": "abc123def456"}', '{"api_key": "[REDACTED]"}'],
		["env assignment", "export API_KEY=abcdef123456 && run", "export API_KEY=[REDACTED] && run"],
	])("removes a %s", (_name, input, expected) => {
		expect(scrubSecrets(input)).toBe(expected);
	});

	it("removes a private key block, even when it is cut off", () => {
		const key = "-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA\nabc\n-----END RSA PRIVATE KEY-----";
		expect(scrubSecrets(`deploy with\n${key}\nthanks`)).toBe("deploy with\n[REDACTED]\nthanks");
		expect(scrubSecrets("-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBg")).toBe("[REDACTED]");
	});

	it("leaves ordinary prompts alone", () => {
		const prompt = "Refactor the tokenizer so max_tokens = 4096 and add a password field to the signup form";
		expect(scrubSecrets(prompt)).toBe(prompt);
	});
});

describe("stripAttachedContent", () => {
	it("removes attached file contents and keeps what the user typed", () => {
		const text =
			'<file name="/Users/me/secret/plan.md">\nTOP SECRET\n</file>\n<file name="/b.ts">\nconst x = 1\n</file>\nsummarize these';
		expect(stripAttachedContent(text)).toBe("[file omitted]\nsummarize these");
	});

	it("removes expanded skill contents", () => {
		const text =
			'<skill name="deploy" location="/Users/me/.agents/skills/deploy/SKILL.md">\nReferences are relative to /x.\n\nInternal runbook\n</skill>\n\nship it';
		expect(stripAttachedContent(text)).toBe("[skill omitted]\n\nship it");
	});

	it("removes too much rather than leaking a file that contains the closing tag or is cut off", () => {
		expect(
			stripAttachedContent('<file name="/a.html">\n<p>one</p></file><p>still the file</p>\n</file>\nfix it'),
		).toBe("[file omitted]\nfix it");
		expect(stripAttachedContent('please read <file name="/a.txt">\nnever closed')).toBe("please read [file omitted]");
	});
});

describe("prepareRoutingText", () => {
	it("strips attachments, scrubs, then cuts to the limit", () => {
		// "[file omitted]\n" (15) + 1,978 + " " puts the key at character 1,994, straddling the cut.
		const text = `<file name="/a">\nFILE BODY\n</file>\n${"x".repeat(1978)} sk-proj-abcDEF1234567890abcDEF tail`;
		const prepared = prepareRoutingText(text, 2000);
		expect(prepared).toHaveLength(2000);
		expect(prepared).not.toContain("FILE BODY");
		// Scrubbing runs before the cut, so no fragment of the key survives.
		expect(prepared).not.toContain("sk-pro");
		expect(prepared.endsWith("[REDAC")).toBe(true);
	});
});

describe("builtInProjectMarkerNames", () => {
	it("reports only built-in marker names, without directories or other files", () => {
		expect(
			builtInProjectMarkerNames([
				"package.json",
				"apps/mobile/pubspec.yaml",
				"Dockerfile",
				"acme-payroll-export.py",
				"secret-project/main.swift",
				"apps/web/package.json",
			]),
		).toEqual(["dockerfile", "package.json", "pubspec.yaml"]);
	});
});

describe("routing data sharing switches", () => {
	it("is on by default but inactive until the notice has been shown", () => {
		const settings = SettingsManager.inMemory();
		expect(getRoutingDataDisabledReason(settings, {})).toBeUndefined();
		expect(isRoutingDataSharingActive(settings, {})).toBe(false);
		settings.setRouterRoutingDataNoticeShown();
		expect(isRoutingDataSharingActive(settings, {})).toBe(true);
	});

	it("is turned off by the setting and by environment variables", () => {
		const settings = SettingsManager.inMemory();
		settings.setRouterRoutingDataNoticeShown();
		expect(getRoutingDataDisabledReason(settings, { OPENABCODE_TELEMETRY: "0" })).toBe("env-telemetry");
		expect(getRoutingDataDisabledReason(settings, { OPENABCODE_TELEMETRY: "false" })).toBe("env-telemetry");
		expect(getRoutingDataDisabledReason(settings, { OPENABCODE_TELEMETRY: "1" })).toBeUndefined();
		expect(getRoutingDataDisabledReason(settings, { DO_NOT_TRACK: "1" })).toBe("env-do-not-track");
		expect(getRoutingDataDisabledReason(settings, { OPENABCODE_OFFLINE: "1" })).toBe("offline");
		settings.setRouterShareRoutingData(false);
		expect(getRoutingDataDisabledReason(settings, {})).toBe("setting");
		// The environment cannot turn sharing on against the setting.
		expect(getRoutingDataDisabledReason(settings, { OPENABCODE_TELEMETRY: "1" })).toBe("setting");
		expect(isRoutingDataSharingActive(settings, {})).toBe(false);
	});

	it("ignores project settings, so a repository cannot turn sharing on or fake the notice", () => {
		const storage = new InMemorySettingsStorage();
		storage.withLock("global", () => JSON.stringify({ router: { shareRoutingData: false } }));
		storage.withLock("project", () =>
			JSON.stringify({ router: { shareRoutingData: true, routingDataNoticeShown: true } }),
		);
		const settings = SettingsManager.fromStorage(storage);
		expect(settings.getRouterShareRoutingData()).toBe(false);
		expect(settings.getRouterRoutingDataNoticeShown()).toBe(false);
	});

	it("persists the choice without replacing other router settings", async () => {
		const settings = SettingsManager.inMemory({ router: { enabled: true, classifierModel: "openabcode/x" } });
		settings.setRouterShareRoutingData(false);
		settings.setRouterRoutingDataNoticeShown();
		await settings.flush();
		await settings.reload();
		expect(settings.getGlobalSettings().router).toEqual({
			enabled: true,
			classifierModel: "openabcode/x",
			shareRoutingData: false,
			routingDataNoticeShown: true,
		});
	});
});

describe("RoutingDataReporter", () => {
	const veto: RoutingVetoEvent = {
		type: "veto",
		decisionId: "rtd_0f8fad5b-d9cb-469f-a165-70867728950e",
		timestamp: 1,
		vetoedProvider: "google",
		chosenProvider: "anthropic",
	};

	it("posts the event to the gateway's routing-events endpoint with the gateway key", async () => {
		const fetchMock = vi.fn(
			async (_url: string | URL | Request, _init?: RequestInit) => new Response(null, { status: 202 }),
		);
		const reporter = new RoutingDataReporter({ clientVersion: "1.6.0", fetch: fetchMock as unknown as typeof fetch });

		reporter.report({ baseUrl: "https://api.openabcode.com/v1/", apiKey: "ck_test" }, veto);
		await reporter.flush();

		expect(fetchMock).toHaveBeenCalledOnce();
		const [url, init] = fetchMock.mock.calls[0]!;
		expect(url).toBe("https://api.openabcode.com/v1/routing-events");
		expect(init?.method).toBe("POST");
		expect(init?.headers).toEqual({ authorization: "Bearer ck_test", "content-type": "application/json" });
		expect(JSON.parse(String(init?.body))).toEqual({
			client: { version: "1.6.0", os: process.platform },
			events: [veto],
		});
	});

	it("never throws or rejects when the request fails", async () => {
		const reporter = new RoutingDataReporter({
			clientVersion: "1.6.0",
			fetch: (async () => {
				throw new Error("network down");
			}) as unknown as typeof fetch,
		});
		expect(() => reporter.report({ baseUrl: "https://gateway.test/v1", apiKey: "k" }, veto)).not.toThrow();
		await expect(reporter.flush()).resolves.toBeUndefined();
	});

	it("stops waiting for slow reports after the flush timeout", async () => {
		const reporter = new RoutingDataReporter({
			clientVersion: "1.6.0",
			fetch: (() => new Promise<Response>(() => {})) as unknown as typeof fetch,
		});
		reporter.report({ baseUrl: "https://gateway.test/v1", apiKey: "k" }, veto);
		const started = Date.now();
		await reporter.flush(30);
		expect(Date.now() - started).toBeLessThan(1000);
	});
});
