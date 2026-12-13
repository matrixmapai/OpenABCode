import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage } from "@openabcode/ai/compat";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProviderChoice } from "../../src/core/router.ts";
import { createHarness, type Harness } from "./harness.ts";

const harnesses: Harness[] = [];

afterEach(async () => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
	for (const harness of harnesses.splice(0)) {
		await harness.session.dispose();
		harness.cleanup();
	}
});

/**
 * A session with Route on. `gateway` puts the listed parts on the OpenABCode Gateway provider;
 * everything else is a direct (BYOK) provider.
 */
async function createRoutedHarness(
	options: { gateway?: Array<"classifier" | ProviderChoice>; noticeShown?: boolean } = {},
) {
	const gateway = options.gateway ?? ["classifier", "openai", "google", "anthropic"];
	const harness = await createHarness({ models: [{ id: "classifier", name: "Classifier" }] });
	harnesses.push(harness);
	const faux = harness.getModel();
	// Gateway models point at the gateway; reports go to the same base URL as their requests.
	const gatewayModel = { ...faux, baseUrl: "https://gateway.test/v1" };
	harness.authStorage.setRuntimeApiKey("openabcode", "ck_gateway_key");
	harness.session.modelRegistry.registerProvider("openabcode", {
		baseUrl: "https://gateway.test/v1",
		apiKey: "ck_gateway_key",
		api: faux.api,
		models: [
			{ ...gatewayModel, id: "gateway-classifier", name: "Gateway classifier" },
			...(["openai", "google", "anthropic"] as const).map((family) => ({
				...gatewayModel,
				id: `${family === "openai" ? "gpt" : family === "google" ? "gemini" : "claude"}-gateway`,
				name: family,
			})),
		],
	});
	const gatewayModelId = { openai: "gpt-gateway", google: "gemini-gateway", anthropic: "claude-gateway" } as const;
	for (const family of ["openai", "google", "anthropic"] as const) {
		if (gateway.includes(family)) {
			harness.settingsManager.setRouterModel(family, `openabcode/${gatewayModelId[family]}`);
			continue;
		}
		harness.authStorage.setRuntimeApiKey(family, "direct-key");
		harness.session.modelRegistry.registerProvider(family, {
			baseUrl: faux.baseUrl,
			apiKey: "direct-key",
			api: faux.api,
			models: [{ ...faux, id: `${family}-direct`, name: family }],
		});
		harness.settingsManager.setRouterModel(family, `${family}/${family}-direct`);
	}
	if (gateway.includes("classifier"))
		harness.settingsManager.setRouterClassifierModel("openabcode", "gateway-classifier");
	else harness.settingsManager.setRouterClassifierModel(faux.provider, faux.id);
	if (options.noticeShown ?? true) harness.settingsManager.setRouterRoutingDataNoticeShown();
	harness.session.setRouteMode("auto");

	const fetchMock = vi
		.spyOn(globalThis, "fetch")
		.mockImplementation(async () => new Response(JSON.stringify({ accepted: 1, stored: 1 }), { status: 202 }));
	const route = (text: string) =>
		(harness.session as unknown as { _maybeRouteModel(text: string): Promise<void> })._maybeRouteModel(text);
	/** Reports are sent in the background; wait for the ones in flight. */
	const settle = () =>
		(harness.session as unknown as { _routingDataReporter: { flush(): Promise<void> } })._routingDataReporter.flush();
	const sent = async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
		await settle();
		return fetchMock.mock.calls.map(([url, init]) => ({
			url: String(url),
			headers: init?.headers as Record<string, string>,
			body: JSON.parse(String(init?.body)) as { client: unknown; events: Array<Record<string, unknown>> },
		}));
	};
	return { harness, route, sent };
}

describe("routing improvement data", () => {
	it("reports a gateway decision with exactly the fields the privacy policy lists", async () => {
		const { harness, route, sent } = await createRoutedHarness();
		for (const name of ["package.json", "Dockerfile", "acme-payroll.py"])
			writeFileSync(join(harness.tempDir, name), "");
		harness.session.agent.state.messages.push(
			{ role: "user", content: "first earlier request", timestamp: 1 },
			{ role: "user", content: `second earlier request ${"y".repeat(400)}`, timestamp: 2 },
		);
		harness.setResponses([fauxAssistantMessage("google")]);

		await route("add a Flutter screen, my key is sk-proj-abcDEF1234567890abcDEF");

		const requests = await sent();
		expect(requests).toHaveLength(1);
		expect(requests[0]!.url).toBe("https://gateway.test/v1/routing-events");
		expect(requests[0]!.headers.authorization).toBe("Bearer ck_gateway_key");
		const [event] = requests[0]!.body.events;
		expect(Object.keys(event!).sort()).toEqual(
			[
				"classifierLatencyMs",
				"classifierModel",
				"heuristicTriggered",
				"id",
				"method",
				"model",
				"previousModel",
				"projectFiles",
				"prompt",
				"provider",
				"recentContext",
				"strategy",
				"timestamp",
				"type",
			].sort(),
		);
		expect(event).toMatchObject({
			type: "decision",
			id: expect.stringMatching(/^rtd_[0-9a-f-]{36}$/),
			strategy: "hybrid",
			method: "classifier",
			provider: "google",
			model: { provider: "openabcode", id: "gemini-gateway" },
			classifierModel: { provider: "openabcode", id: "gateway-classifier" },
			heuristicTriggered: false,
			// Credentials are scrubbed before anything leaves the machine.
			prompt: "add a Flutter screen, my key is [REDACTED]",
			// Only built-in marker names: no other file names from the project.
			projectFiles: ["dockerfile", "package.json"],
		});
		expect(event!.recentContext).toEqual(["first earlier request", `second earlier request ${"y".repeat(177)}`]);
		expect(typeof event!.classifierLatencyMs).toBe("number");
		// The audit entry in the session file and the reported event describe the same decision.
		const entry = harness.sessionManager
			.getEntries()
			.find((e) => e.type === "custom" && e.customType === "openabcode-routing");
		expect((entry as { data: { id: string } }).data.id).toBe(event!.id);
	});

	it("cuts the prompt to 2,000 characters and leaves out attached file contents", async () => {
		const { harness, route, sent } = await createRoutedHarness();
		harness.setResponses([fauxAssistantMessage("anthropic")]);

		await route(`<file name="/Users/me/notes.md">\nCONFIDENTIAL NOTES\n</file>\nsummarize this ${"z".repeat(5000)}`);

		const [event] = (await sent())[0]!.body.events;
		expect(event!.prompt as string).toHaveLength(2000);
		expect((event!.prompt as string).startsWith("[file omitted]\nsummarize this zzz")).toBe(true);
		expect(JSON.stringify(event)).not.toContain("CONFIDENTIAL");
		expect(JSON.stringify(event)).not.toContain("/Users/me");
	});

	it("sends nothing before the notice has been shown", async () => {
		const { harness, route, sent } = await createRoutedHarness({ noticeShown: false });
		harness.setResponses([fauxAssistantMessage("google")]);
		await route("add a Flutter screen");
		expect(harness.session.model?.id).toBe("gemini-gateway");
		expect(await sent()).toEqual([]);
	});

	it.each([
		["the setting", (harness: Harness) => harness.settingsManager.setRouterShareRoutingData(false)],
		["OPENABCODE_TELEMETRY=0", () => vi.stubEnv("OPENABCODE_TELEMETRY", "0")],
		["DO_NOT_TRACK=1", () => vi.stubEnv("DO_NOT_TRACK", "1")],
		["offline mode", () => vi.stubEnv("OPENABCODE_OFFLINE", "1")],
	])("sends nothing when sharing is turned off by %s", async (_name, turnOff) => {
		const { harness, route, sent } = await createRoutedHarness();
		turnOff(harness);
		harness.setResponses([fauxAssistantMessage("google")]);
		await route("add a Flutter screen");
		expect(harness.session.model?.id).toBe("gemini-gateway");
		expect(await sent()).toEqual([]);
	});

	it("sends nothing for decisions that do not go through the gateway", async () => {
		const { harness, route, sent } = await createRoutedHarness({ gateway: [] });
		harness.setResponses([fauxAssistantMessage("google")]);
		await route("add a Flutter screen");
		expect(harness.session.model?.id).toBe("google-direct");
		expect(await sent()).toEqual([]);
	});

	it("reports a decision whose classifier ran on the gateway even when the task runs on a direct provider", async () => {
		const { harness, route, sent } = await createRoutedHarness({ gateway: ["classifier"] });
		harness.setResponses([fauxAssistantMessage("google")]);
		await route("add a Flutter screen");
		expect(harness.session.model?.id).toBe("google-direct");
		expect((await sent()).map((request) => request.body.events[0]!.method)).toEqual(["classifier"]);

		// The next prompt reuses the choice without the classifier: nothing touches the gateway.
		await route("continue with this task");
		expect(await sent()).toHaveLength(1);
	});

	it("reports sticky and fallback decisions for gateway models", async () => {
		const { harness, route, sent } = await createRoutedHarness();
		harness.setResponses([fauxAssistantMessage("google")]);
		await route("add a Flutter screen");
		await route("continue with this task");
		harness.setResponses([
			fauxAssistantMessage("", { stopReason: "error", errorMessage: "503 upstream said secret-detail" }),
		]);
		await route("write unit tests and wire up the ci/cd pipeline");

		const events = (await sent()).map((request) => request.body.events[0]!);
		expect(events.map((event) => event.method)).toEqual(["classifier", "sticky", "fallback"]);
		expect(events[1]).not.toHaveProperty("classifierModel");
		expect(events[1]).not.toHaveProperty("heuristicTriggered");
		// Only the failure category is reported, never the provider's error text.
		expect(events[2]).toMatchObject({ classifierError: "error", heuristicTriggered: true, provider: "google" });
		expect(JSON.stringify(events[2])).not.toContain("secret-detail");
	});

	it("reports a veto of a reported decision, and nothing for an unreported one", async () => {
		const { harness, route, sent } = await createRoutedHarness();
		harness.setResponses([fauxAssistantMessage("google")]);
		await route("add a Flutter screen");
		const claude = harness.session.modelRegistry.find("openabcode", "claude-gateway")!;
		await harness.session.setModel(claude);

		const events = (await sent()).map((request) => request.body.events[0]!);
		expect(events).toHaveLength(2);
		expect(events[1]).toEqual({
			type: "veto",
			decisionId: events[0]!.id,
			timestamp: expect.any(Number),
			vetoedProvider: "google",
			chosenProvider: "anthropic",
		});

		// Sharing turned off before the next decision: neither it nor its veto is reported.
		harness.settingsManager.setRouterShareRoutingData(false);
		harness.session.setRouteMode("auto");
		await route("write unit tests and wire up the ci/cd pipeline");
		await harness.session.setModel(harness.session.modelRegistry.find("openabcode", "gpt-gateway")!);
		expect(await sent()).toHaveLength(2);
	});

	it("never delays or fails routing when reporting fails", async () => {
		const { harness, route } = await createRoutedHarness();
		vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network down"));
		harness.setResponses([fauxAssistantMessage("google")]);
		await expect(route("add a Flutter screen")).resolves.toBeUndefined();
		expect(harness.session.model?.id).toBe("gemini-gateway");
	});
});
