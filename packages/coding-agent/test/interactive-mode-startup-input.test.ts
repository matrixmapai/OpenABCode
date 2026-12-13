import type { AgentMessage } from "@openabcode/agent-core";
import type { Component } from "@openabcode/tui";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { RouteClassifierCheck, RouteStatus } from "../src/core/agent-session.ts";
import { ROUTE_PROVIDER_CHOICES } from "../src/core/router.ts";
import type { ChoiceSelectorComponent } from "../src/modes/interactive/components/choice-selector.ts";
import { InteractiveMode } from "../src/modes/interactive/interactive-mode.ts";
import { initTheme } from "../src/modes/interactive/theme/theme.ts";
import { stripAnsi } from "../src/utils/ansi.ts";

type SubmitContext = {
	defaultEditor: { onSubmit?: (text: string) => void };
	editor: {
		addToHistory?: (text: string) => void;
		setText: (text: string) => void;
	};
	session: {
		isCompacting: boolean;
		isStreaming: boolean;
		isBashRunning: boolean;
		prompt: (text: string, options?: unknown) => Promise<void>;
	};
	flushPendingBashComponents: () => void;
	onInputCallback?: (text: string) => void;
	pendingUserInputs: string[];
};

type InputContext = {
	onInputCallback?: (text: string) => void;
	pendingUserInputs: string[];
};

type InteractiveModePrivate = {
	setupEditorSubmitHandler(this: SubmitContext): void;
	getUserInput(this: InputContext): Promise<string>;
	renderSubmittedPrompt(this: SubmittedPromptContext, message: AgentMessage): void;
};

type SubmittedPromptContext = {
	optimisticallyRenderedUserMessages: WeakSet<AgentMessage>;
	addMessageToChat: (message: AgentMessage) => void;
	editor: { setText: (text: string) => void };
	showWorkingStatus: () => void;
	ui: { requestRender: () => void };
};

const interactiveModePrototype = InteractiveMode.prototype as unknown as InteractiveModePrivate;

function createSubmitContext(): SubmitContext {
	return {
		defaultEditor: {},
		editor: {
			addToHistory: vi.fn(),
			setText: vi.fn(),
		},
		session: {
			isCompacting: false,
			isStreaming: false,
			isBashRunning: false,
			prompt: vi.fn(async () => {}),
		},
		flushPendingBashComponents: vi.fn(),
		pendingUserInputs: [],
	};
}

describe("InteractiveMode startup input", () => {
	it("queues a normal prompt submitted before the input callback is installed", async () => {
		const context = createSubmitContext();
		interactiveModePrototype.setupEditorSubmitHandler.call(context);

		await context.defaultEditor.onSubmit?.(" early prompt ");

		expect(context.pendingUserInputs).toEqual(["early prompt"]);
		expect(context.flushPendingBashComponents).toHaveBeenCalledTimes(1);
		expect(context.editor.addToHistory).toHaveBeenCalledWith("early prompt");
	});

	it("returns queued startup input before installing a new input callback", async () => {
		const context: InputContext = {
			pendingUserInputs: ["queued prompt"],
		};

		await expect(interactiveModePrototype.getUserInput.call(context)).resolves.toBe("queued prompt");
		expect(context.onInputCallback).toBeUndefined();
		expect(context.pendingUserInputs).toEqual([]);
	});

	it("renders and clears a submitted prompt immediately", () => {
		const message: AgentMessage = {
			role: "user",
			content: [{ type: "text", text: "route this" }],
			timestamp: Date.now(),
		};
		const context: SubmittedPromptContext = {
			optimisticallyRenderedUserMessages: new WeakSet(),
			addMessageToChat: vi.fn(),
			editor: { setText: vi.fn() },
			showWorkingStatus: vi.fn(),
			ui: { requestRender: vi.fn() },
		};

		interactiveModePrototype.renderSubmittedPrompt.call(context, message);

		expect(context.optimisticallyRenderedUserMessages.has(message)).toBe(true);
		expect(context.addMessageToChat).toHaveBeenCalledWith(message);
		expect(context.editor.setText).toHaveBeenCalledWith("");
		expect(context.showWorkingStatus).toHaveBeenCalledTimes(1);
		expect(context.ui.requestRender).toHaveBeenCalledTimes(1);
	});
});

describe("InteractiveMode /route configuration flow", () => {
	beforeAll(() => initTheme("dark"));

	function createRouteContext(
		models: Array<{ provider: string; id: string }>,
		classifierCheck: () => RouteClassifierCheck = () => ({
			ok: true,
			model: { provider: "faux", id: "classifier" },
			latencyMs: 1,
		}),
	) {
		const routerModels: Record<string, string> = {};
		let classifierModel: string | undefined;
		let enabled = false;
		let setupCompleted = false;
		let shareRoutingData = true;
		let routingDataNoticeShown = false;
		let routeMode: "auto" | "manual" = "manual";
		let selector: ChoiceSelectorComponent | undefined;

		const context: Record<string, unknown> = {
			getModelCandidates: vi.fn(async () => models),
			resolveRouteCandidate: (InteractiveMode.prototype as unknown as Record<string, unknown>).resolveRouteCandidate,
			resolveRouteSetup: (InteractiveMode.prototype as unknown as Record<string, unknown>).resolveRouteSetup,
			saveSuggestedRouteSetup: (InteractiveMode.prototype as unknown as Record<string, unknown>)
				.saveSuggestedRouteSetup,
			showRouteConfirmation: (InteractiveMode.prototype as unknown as Record<string, unknown>).showRouteConfirmation,
			offerRouteAfterLogin: (InteractiveMode.prototype as unknown as Record<string, unknown>).offerRouteAfterLogin,
			dismissRouteSetup: (InteractiveMode.prototype as unknown as Record<string, unknown>).dismissRouteSetup,
			...Object.fromEntries(
				[
					"maybeShowRoutingDataNotice",
					"showRoutingDataNotice",
					"routeUsesGateway",
					"describeRoutingDataState",
					"setRoutingDataSharing",
					"handlePrivacyCommand",
					"showPrivacySelector",
				].map((name) => [name, (InteractiveMode.prototype as unknown as Record<string, unknown>)[name]]),
			),
			disableRouteWithCurrentModel: (InteractiveMode.prototype as unknown as Record<string, unknown>)
				.disableRouteWithCurrentModel,
			enableRouteIfConfigured: (InteractiveMode.prototype as unknown as Record<string, unknown>)
				.enableRouteIfConfigured,
			verifyRouteClassifier: (InteractiveMode.prototype as unknown as Record<string, unknown>).verifyRouteClassifier,
			showRouteStatusSummary: (InteractiveMode.prototype as unknown as Record<string, unknown>)
				.showRouteStatusSummary,
			handleRouteCommand: (InteractiveMode.prototype as unknown as Record<string, unknown>).handleRouteCommand,
			showRouteSelector: vi.fn(async () => {}),
			showFixedModelFlow: vi.fn(async () => {}),
			showRouteClassifierSelector: vi.fn(async () => {}),
			showRouteFamilyModelSelector: vi.fn(async () => {}),
			handleLoginCommand: vi.fn(async () => {}),
			showStatus: vi.fn(),
			showWarning: vi.fn(),
			showError: vi.fn(),
			footer: { invalidate: vi.fn() },
			ui: { requestRender: vi.fn() },
			chatContainer: { addChild: vi.fn() },
			showSelector: (create: (done: () => void) => { component: Component; focus: Component }) => {
				selector = create(() => {}).component as ChoiceSelectorComponent;
			},
			session: {
				get routeMode() {
					return routeMode;
				},
				routeStrategy: "hybrid",
				model: models[0],
				getRouteStatus: vi.fn(
					(): RouteStatus => ({
						mode: routeMode,
						strategy: "hybrid",
						active: routeMode === "auto" && Boolean(classifierModel) && Object.keys(routerModels).length >= 2,
						availableChoices: ROUTE_PROVIDER_CHOICES.filter((choice) => routerModels[choice]),
						missingChoices: ROUTE_PROVIDER_CHOICES.filter((choice) => !routerModels[choice]),
					}),
				),
				setRouteMode: vi.fn((mode: "auto" | "manual") => {
					routeMode = mode;
				}),
				checkRouteClassifier: vi.fn(async () => classifierCheck()),
				setFixedModelAndDisableRouter: vi.fn(async () => {
					routeMode = "manual";
					enabled = false;
					setupCompleted = true;
				}),
				modelRegistry: {
					hasConfiguredAuth: vi.fn(() => true),
				},
			},
			settingsManager: {
				getRouterClassifierModel: vi.fn(() => classifierModel),
				setRouterClassifierModel: vi.fn((provider: string, id: string) => {
					classifierModel = `${provider}/${id}`;
				}),
				getRouterModels: vi.fn(() => ({ ...routerModels })),
				setRouterModel: vi.fn((family: string, ref: string) => {
					routerModels[family] = ref;
				}),
				setRouterEnabledAndSetupCompleted: vi.fn((next: boolean) => {
					enabled = next;
					setupCompleted = true;
				}),
				getRouterSetupCompleted: vi.fn(() => setupCompleted),
				getRouterShareRoutingData: vi.fn(() => shareRoutingData),
				setRouterShareRoutingData: vi.fn((next: boolean) => {
					shareRoutingData = next;
				}),
				getRouterRoutingDataNoticeShown: vi.fn(() => routingDataNoticeShown),
				setRouterRoutingDataNoticeShown: vi.fn(() => {
					routingDataNoticeShown = true;
				}),
			},
		};

		return {
			context,
			getState: () => ({ routerModels: { ...routerModels }, classifierModel, enabled, routeMode }),
			getPrivacy: () => ({ shareRoutingData, routingDataNoticeShown }),
			/** Everything added to the chat as its own lines (not status updates), rendered to text. */
			chatText: () =>
				(context.chatContainer as { addChild: ReturnType<typeof vi.fn> }).addChild.mock.calls
					.map(([child]) => stripAnsi((child as Component).render(400).join("\n")))
					.join("\n"),
			/** Run a /route subcommand. */
			route: (arg: string) => (context.handleRouteCommand as (arg?: string) => Promise<void>).call(context, arg),
			/** The confirmation screen opened by the last command, if any. */
			takeSelector: () => {
				const opened = selector;
				selector = undefined;
				return opened;
			},
			/** Choose an item on the confirmation screen and wait for the resulting enable attempt. */
			choose: async (value: string) => {
				const opened = selector;
				selector = undefined;
				if (!opened) throw new Error("No selector opened");
				const checks = (context.session as { checkRouteClassifier: ReturnType<typeof vi.fn> }).checkRouteClassifier;
				const before = checks.mock.calls.length;
				opened.getSelectList().onSelect?.({ value, label: value });
				if (value === "enable") await vi.waitFor(() => expect(checks.mock.calls.length).toBe(before + 1));
				await new Promise((resolve) => setTimeout(resolve, 0));
			},
		};
	}

	const gatewayModels = [
		{ provider: "openabcode", id: "claude-opus-4-8" },
		{ provider: "openabcode", id: "gpt-5.5" },
		{ provider: "openabcode", id: "gemini-3.1-pro-preview" },
		{ provider: "openabcode", id: "gemini-3.1-flash-lite" },
	];

	it("shows the suggested models for confirmation and saves them only after the user enables Route", async () => {
		const { context, getState, route, takeSelector, choose } = createRouteContext(gatewayModels);

		await route("on");

		// Nothing is saved or enabled until the user has seen the models.
		expect(getState()).toEqual({ routerModels: {}, classifierModel: undefined, enabled: false, routeMode: "manual" });
		const confirmation = takeSelector();
		const rendered = confirmation?.render(120).join("\n") ?? "";
		expect(rendered).toContain("Confirm models");
		expect(rendered).toContain("claude-opus-4-8 [openabcode] (suggested)");
		expect(rendered).toContain("gpt-5.5 [openabcode] (suggested)");
		expect(rendered).toContain("gemini-3.1-pro-preview [openabcode] (suggested)");
		expect(rendered).toContain("Classifier: gemini-3.1-flash-lite [openabcode] (suggested)");

		await route("on");
		await choose("enable");

		const state = getState();
		expect(state.classifierModel).toBe("openabcode/gemini-3.1-flash-lite");
		expect(state.routerModels).toEqual({
			anthropic: "openabcode/claude-opus-4-8",
			openai: "openabcode/gpt-5.5",
			google: "openabcode/gemini-3.1-pro-preview",
		});
		expect(state.enabled).toBe(true);
		expect(state.routeMode).toBe("auto");
		expect(context.showStatus).toHaveBeenLastCalledWith("Route on");

		// With every slot saved, /route on needs no confirmation.
		await route("on");
		expect(takeSelector()).toBeUndefined();
		expect(context.showStatus).toHaveBeenLastCalledWith("Route on");
	});

	it("does not save suggestions when the user only looks at Route or cancels the confirmation", async () => {
		const { context, getState, route, takeSelector } = createRouteContext(gatewayModels);
		context.showRouteSelector = (InteractiveMode.prototype as unknown as Record<string, unknown>).showRouteSelector;

		await route("status");
		expect(context.showStatus).toHaveBeenLastCalledWith(
			expect.stringContaining("Claude: not set (suggested: claude-opus-4-8 [openabcode])"),
		);
		await (context.showRouteSelector as () => Promise<void>).call(context);
		expect(takeSelector()?.render(200).join("\n")).toContain("Suggested: claude-opus-4-8 [openabcode]");

		await route("on");
		takeSelector()?.getSelectList().onCancel?.();

		expect(getState()).toEqual({ routerModels: {}, classifierModel: undefined, enabled: false, routeMode: "manual" });
	});

	it("lets the user choose models instead of enabling with the suggestions", async () => {
		const { context, getState, route, choose } = createRouteContext(gatewayModels);

		await route("on");
		await choose("customize");

		expect(context.showRouteSelector).toHaveBeenCalledOnce();
		expect(getState()).toMatchObject({ routerModels: {}, enabled: false, routeMode: "manual" });
	});

	it("does not enable Route when the classifier check fails", async () => {
		const { context, getState, route, choose } = createRouteContext(gatewayModels, () => ({
			ok: false,
			model: { provider: "openabcode", id: "gemini-3.1-flash-lite" },
			error: "403: Invalid OpenABCode bearer token",
		}));

		await route("on");
		await choose("enable");

		expect(getState()).toMatchObject({ enabled: false, routeMode: "manual" });
		expect(context.showError).toHaveBeenCalledWith(
			"Route classifier check failed (gemini-3.1-flash-lite [openabcode]): 403: Invalid OpenABCode bearer token",
		);
		expect(context.showStatus).toHaveBeenLastCalledWith(expect.stringContaining("Route not enabled"));
		expect(context.showStatus).not.toHaveBeenCalledWith("Route on");
	});

	it("refuses to enable Route with fewer than two families, without asking for anything else", async () => {
		const { context, getState, route, takeSelector } = createRouteContext([
			{ provider: "anthropic", id: "claude-sonnet-4-6" },
		]);

		await route("on");

		expect(takeSelector()).toBeUndefined();
		expect(getState()).toMatchObject({ routerModels: {}, enabled: false, routeMode: "manual" });
		expect(context.showWarning).toHaveBeenCalledWith(
			expect.stringContaining("Route requires at least 2 model families"),
		);
		expect(context.showRouteClassifierSelector).not.toHaveBeenCalled();
		expect(context.showRouteFamilyModelSelector).not.toHaveBeenCalled();
	});

	it("supports /route off and /route status subcommands directly", async () => {
		const { context, getState, route, choose } = createRouteContext([
			{ provider: "anthropic", id: "claude-sonnet-4-6" },
			{ provider: "openai", id: "gpt-5.4" },
		]);

		await route("on");
		await choose("enable");
		expect(getState().routeMode).toBe("auto");
		expect(context.showStatus).toHaveBeenLastCalledWith("Route on (degraded)");

		await route("status");
		expect(context.showStatus).toHaveBeenLastCalledWith(
			expect.stringContaining("Route ON (degraded) · Strategy: hybrid · Claude: claude-sonnet-4-6 [anthropic]"),
		);

		await route("off");
		expect(getState().routeMode).toBe("manual");
		expect(context.showStatus).toHaveBeenLastCalledWith("Route off · claude-sonnet-4-6 [anthropic]");
	});

	it("treats Esc on first-run Route setup as not now and stops asking again", async () => {
		const { context, getState, takeSelector } = createRouteContext(gatewayModels);
		const settings = context.settingsManager as { getRouterSetupCompleted: () => boolean };
		context.showRouteSelector = (InteractiveMode.prototype as unknown as Record<string, unknown>).showRouteSelector;
		const openDashboard = () => (context.showRouteSelector as (title?: string) => Promise<void>).call(context);

		await openDashboard();
		expect(settings.getRouterSetupCompleted()).toBe(false);
		takeSelector()?.getSelectList().onCancel?.();

		expect(settings.getRouterSetupCompleted()).toBe(true);
		expect(getState()).toEqual({ routerModels: {}, classifierModel: undefined, enabled: false, routeMode: "manual" });
		expect(context.showStatus).toHaveBeenLastCalledWith("Route is off. Run /route anytime to turn it on.");

		// Later visits to /route close silently.
		(context.showStatus as ReturnType<typeof vi.fn>).mockClear();
		await openDashboard();
		takeSelector()?.getSelectList().onCancel?.();
		expect(context.showStatus).not.toHaveBeenCalled();
	});

	it("treats Esc on the first-run confirmation screen as not now", async () => {
		const { context, getState, route, takeSelector } = createRouteContext(gatewayModels);
		const settings = context.settingsManager as { getRouterSetupCompleted: () => boolean };

		await route("on");
		takeSelector()?.getSelectList().onCancel?.();

		expect(settings.getRouterSetupCompleted()).toBe(true);
		expect(getState()).toMatchObject({ routerModels: {}, enabled: false, routeMode: "manual" });
		expect(context.showStatus).toHaveBeenLastCalledWith("Route is off. Run /route anytime to turn it on.");
	});

	it("turns Route off from the dashboard the same way as /route off", async () => {
		const { context, getState, route, choose, takeSelector } = createRouteContext(gatewayModels);
		context.showRouteSelector = (InteractiveMode.prototype as unknown as Record<string, unknown>).showRouteSelector;
		const openDashboard = () => (context.showRouteSelector as () => Promise<void>).call(context);
		const selectOff = async () => {
			takeSelector()?.getSelectList().onSelect?.({ value: "off", label: "off" });
			await new Promise((resolve) => setTimeout(resolve, 0));
		};
		await route("on");
		await choose("enable");
		expect(getState().routeMode).toBe("auto");

		// Route on: off keeps the current model without asking for a provider or model.
		await openDashboard();
		await selectOff();
		expect(getState().routeMode).toBe("manual");
		expect(context.showStatus).toHaveBeenLastCalledWith("Route off · claude-opus-4-8 [openabcode]");
		expect(context.showFixedModelFlow).not.toHaveBeenCalled();

		// Route already off: the same row opens the fixed-model picker.
		await openDashboard();
		await selectOff();
		expect(context.showFixedModelFlow).toHaveBeenCalledOnce();
	});

	it("shows the routing data notice once when Route starts using the gateway, before anything is shared", async () => {
		const { context, getPrivacy, chatText, route, choose } = createRouteContext(gatewayModels);

		await route("on");
		expect(getPrivacy().routingDataNoticeShown).toBe(false);
		await choose("enable");

		expect(getPrivacy().routingDataNoticeShown).toBe(true);
		const notice = chatText();
		expect(notice).toContain("Routing data sharing is on");
		expect(notice).toContain("the prompt being routed (first 2,000 characters");
		expect(notice).toContain("Turn it off anytime with /privacy");
		expect(notice).toContain("https://openabcode.com/privacy");

		// It is not repeated on later enables or starts.
		const addChild = (context.chatContainer as { addChild: ReturnType<typeof vi.fn> }).addChild;
		addChild.mockClear();
		await route("on");
		(context.maybeShowRoutingDataNotice as () => void).call(context);
		expect(addChild).not.toHaveBeenCalled();
	});

	it("does not show the routing data notice when Route does not use the gateway or sharing is off", async () => {
		const direct = createRouteContext([
			{ provider: "anthropic", id: "claude-sonnet-4-6" },
			{ provider: "openai", id: "gpt-5.4" },
		]);
		await direct.route("on");
		await direct.choose("enable");
		expect(direct.getState().routeMode).toBe("auto");
		expect(direct.getPrivacy().routingDataNoticeShown).toBe(false);
		expect(direct.chatText()).not.toContain("Routing data sharing");

		const optedOut = createRouteContext(gatewayModels);
		await optedOut.route("on");
		(optedOut.context.handlePrivacyCommand as (arg?: string) => void).call(optedOut.context, "off");
		await optedOut.choose("enable");
		expect(optedOut.getState().routeMode).toBe("auto");
		expect(optedOut.getPrivacy()).toEqual({ shareRoutingData: false, routingDataNoticeShown: false });
		expect(optedOut.chatText()).not.toContain("Routing data sharing is on");
	});

	it("turns routing data sharing off and on with /privacy", async () => {
		const { context, getPrivacy, chatText, takeSelector } = createRouteContext(gatewayModels);
		const privacy = (arg?: string) => (context.handlePrivacyCommand as (arg?: string) => void).call(context, arg);

		privacy("status");
		expect(context.showStatus).toHaveBeenLastCalledWith(expect.stringContaining("Routing data sharing: on"));

		privacy("off");
		expect(getPrivacy().shareRoutingData).toBe(false);
		expect(context.showStatus).toHaveBeenLastCalledWith(expect.stringContaining("Routing data sharing is off"));
		privacy("status");
		expect(context.showStatus).toHaveBeenLastCalledWith(expect.stringContaining("Routing data sharing: off"));

		// Turning it on shows what is shared, which also counts as the notice.
		privacy("on");
		expect(getPrivacy()).toEqual({ shareRoutingData: true, routingDataNoticeShown: true });
		expect(chatText()).toContain("Routing data sharing is on");

		// The selector describes what is shared and applies the choice.
		privacy();
		const selector = takeSelector()!;
		const rendered = stripAnsi(selector.render(400).join("\n"));
		expect(rendered).toContain("Privacy · Routing data");
		expect(rendered).toContain("File contents, tool output and model responses are not included");
		expect(selector.getSelectList().getSelectedItem()?.value).toBe("on");
		selector.getSelectList().onSelect?.({ value: "off", label: "off" });
		expect(getPrivacy().shareRoutingData).toBe(false);

		privacy("maybe");
		expect(context.showError).toHaveBeenLastCalledWith("Usage: /privacy [on|off|status]");
	});

	it("reports when an environment variable keeps sharing off despite /privacy on", async () => {
		vi.stubEnv("OPENABCODE_TELEMETRY", "0");
		try {
			const { context, getPrivacy, chatText } = createRouteContext(gatewayModels);
			const privacy = (arg?: string) => (context.handlePrivacyCommand as (arg?: string) => void).call(context, arg);
			privacy("status");
			expect(context.showStatus).toHaveBeenLastCalledWith(
				expect.stringContaining("Routing data sharing: off (OPENABCODE_TELEMETRY is set to off)"),
			);
			privacy("on");
			expect(context.showWarning).toHaveBeenLastCalledWith(
				expect.stringContaining("has no effect until that changes"),
			);
			expect(getPrivacy().routingDataNoticeShown).toBe(false);
			expect(chatText()).not.toContain("Routing data sharing is on");
		} finally {
			vi.unstubAllEnvs();
		}
	});

	it("continues first-run Route setup right after a login", async () => {
		const { context } = createRouteContext(gatewayModels);

		await (context.offerRouteAfterLogin as () => Promise<void>).call(context);

		expect(context.showRouteSelector).toHaveBeenCalledWith("Route setup");
	});

	it("points out a family that became available while Route is on", async () => {
		const models = [
			{ provider: "anthropic", id: "claude-sonnet-4-6" },
			{ provider: "openai", id: "gpt-5.4" },
		];
		const { context, getState, route, choose, takeSelector } = createRouteContext(models);
		await route("on");
		await choose("enable");

		// Logging in to a provider that Route already uses changes nothing.
		await (context.offerRouteAfterLogin as () => Promise<void>).call(context);
		expect((context.chatContainer as { addChild: ReturnType<typeof vi.fn> }).addChild).not.toHaveBeenCalled();

		models.push({ provider: "google", id: "gemini-3.1-pro-preview" });
		await (context.offerRouteAfterLogin as () => Promise<void>).call(context);

		expect(context.showRouteSelector).not.toHaveBeenCalled();
		const added = (context.chatContainer as { addChild: ReturnType<typeof vi.fn> }).addChild.mock.calls
			.map(([child]) => (child as Component).render(120).join("\n"))
			.join("\n");
		expect(added).toContain("Route can now also use Gemini. Run /route on to review and add.");
		// The new family is not added behind the user's back.
		expect(getState().routerModels.google).toBeUndefined();

		await route("on");
		expect(takeSelector()?.render(120).join("\n")).toContain("gemini-3.1-pro-preview [google] (suggested)");
	});

	it("does not bring up Route after a login when Route was turned off", async () => {
		const { context, route } = createRouteContext(gatewayModels);
		await route("off");

		await (context.offerRouteAfterLogin as () => Promise<void>).call(context);

		expect(context.showRouteSelector).not.toHaveBeenCalled();
		expect((context.chatContainer as { addChild: ReturnType<typeof vi.fn> }).addChild).not.toHaveBeenCalled();
	});
});
