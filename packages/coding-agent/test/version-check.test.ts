import { afterEach, describe, expect, it, vi } from "vitest";
import {
	checkForNewPiVersion,
	comparePackageVersions,
	getLatestPiRelease,
	getLatestPiVersion,
	isNewerPackageVersion,
	requireLatestPiRelease,
} from "../src/utils/version-check.ts";

const originalSkipVersionCheck = process.env.OPENABCODE_SKIP_VERSION_CHECK;
const originalOffline = process.env.OPENABCODE_OFFLINE;

afterEach(() => {
	vi.unstubAllGlobals();
	if (originalSkipVersionCheck === undefined) {
		delete process.env.OPENABCODE_SKIP_VERSION_CHECK;
	} else {
		process.env.OPENABCODE_SKIP_VERSION_CHECK = originalSkipVersionCheck;
	}
	if (originalOffline === undefined) {
		delete process.env.OPENABCODE_OFFLINE;
	} else {
		process.env.OPENABCODE_OFFLINE = originalOffline;
	}
});

describe("version checks", () => {
	it("compares package versions", () => {
		expect(comparePackageVersions("0.70.6", "0.70.5")).toBeGreaterThan(0);
		expect(comparePackageVersions("0.70.5", "0.70.5")).toBe(0);
		expect(comparePackageVersions("0.70.4", "0.70.5")).toBeLessThan(0);
		expect(comparePackageVersions("5.0.0-beta.20", "5.0.0-beta.9")).toBeGreaterThan(0);
		expect(isNewerPackageVersion("0.70.5", "0.70.5")).toBe(false);
		expect(isNewerPackageVersion("0.70.6", "0.70.5")).toBe(true);
	});

	it("returns only newer versions", async () => {
		const fetchMock = vi.fn(async () => Response.json({ version: "1.2.3" }));
		vi.stubGlobal("fetch", fetchMock);

		await expect(checkForNewPiVersion("1.2.3")).resolves.toBeUndefined();
		await expect(checkForNewPiVersion("1.2.2")).resolves.toEqual({ version: "1.2.3" });
	});

	it("uses the version check api with an openabcode user agent", async () => {
		const fetchMock = vi.fn(async () => Response.json({ version: "1.2.4" }));
		vi.stubGlobal("fetch", fetchMock);

		await expect(getLatestPiVersion("1.2.3")).resolves.toBe("1.2.4");
		expect(fetchMock).toHaveBeenCalledWith(
			"https://openabcode.com/api/latest-version",
			expect.objectContaining({
				headers: expect.objectContaining({
					"User-Agent": expect.stringMatching(/^openabcode\/1\.2\.3 /),
					accept: "application/json",
				}),
			}),
		);
	});

	it("returns the active package metadata from the version check api", async () => {
		const fetchMock = vi.fn(async () =>
			Response.json({
				packageName: "@new-scope/pi",
				version: "1.2.4",
			}),
		);
		vi.stubGlobal("fetch", fetchMock);

		await expect(getLatestPiRelease("1.2.3")).resolves.toEqual({
			packageName: "@new-scope/pi",
			version: "1.2.4",
		});
	});

	it("returns update notes from the version check api", async () => {
		const fetchMock = vi.fn(async () => Response.json({ note: " **Read this** ", version: "1.2.4" }));
		vi.stubGlobal("fetch", fetchMock);

		await expect(getLatestPiRelease("1.2.3")).resolves.toEqual({ note: "**Read this**", version: "1.2.4" });
	});

	it("skips api calls when version checks are disabled", async () => {
		process.env.OPENABCODE_SKIP_VERSION_CHECK = "1";
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		await expect(getLatestPiVersion("1.2.3")).resolves.toBeUndefined();
		expect(fetchMock).not.toHaveBeenCalled();
	});

	describe("when the OpenABCode site cannot answer", () => {
		const NPM_URL = "https://registry.npmjs.org/@openabcode%2fcoding-agent/latest";
		const siteDown =
			(status = 404) =>
			(url: string | URL | Request) =>
				String(url).startsWith("https://openabcode.com/")
					? new Response("Not Found", { status })
					: Response.json({ name: "@openabcode/coding-agent", version: "1.6.1" });

		it("falls back to the npm registry for the same package", async () => {
			const fetchMock = vi.fn(async (url: string | URL | Request) => siteDown()(url));
			vi.stubGlobal("fetch", fetchMock);

			await expect(requireLatestPiRelease("1.6.0")).resolves.toEqual({
				version: "1.6.1",
				packageName: "@openabcode/coding-agent",
			});
			expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
				"https://openabcode.com/api/latest-version",
				NPM_URL,
			]);
			expect(fetchMock).toHaveBeenLastCalledWith(
				NPM_URL,
				expect.objectContaining({ headers: expect.objectContaining({ accept: "application/json" }) }),
			);
		});

		it("falls back when the site is unreachable or returns no version", async () => {
			vi.stubGlobal(
				"fetch",
				vi.fn(async (url: string | URL | Request) => {
					if (String(url).startsWith("https://openabcode.com/")) throw new Error("connect ECONNREFUSED");
					return Response.json({ version: "1.6.1" });
				}),
			);
			await expect(requireLatestPiRelease("1.6.0")).resolves.toMatchObject({ version: "1.6.1" });

			vi.stubGlobal(
				"fetch",
				vi.fn(async (url: string | URL | Request) =>
					String(url).startsWith("https://openabcode.com/")
						? Response.json({})
						: Response.json({ version: "1.6.2" }),
				),
			);
			await expect(requireLatestPiRelease("1.6.0")).resolves.toMatchObject({ version: "1.6.2" });
		});

		it("does not touch the registry when the site answers", async () => {
			const fetchMock = vi.fn(async () => Response.json({ version: "1.7.0" }));
			vi.stubGlobal("fetch", fetchMock);
			await expect(requireLatestPiRelease("1.6.0")).resolves.toEqual({ version: "1.7.0" });
			expect(fetchMock).toHaveBeenCalledOnce();
		});

		it("names every source that failed", async () => {
			vi.stubGlobal(
				"fetch",
				vi.fn(
					async (url: string | URL | Request) =>
						new Response("", { status: String(url).includes("npmjs") ? 503 : 404 }),
				),
			);
			await expect(requireLatestPiRelease("1.6.0")).rejects.toThrow(
				"openabcode.com: HTTP 404; npm registry: HTTP 503",
			);
		});

		it("is used by the startup check too, and stays silent when everything fails", async () => {
			vi.stubGlobal(
				"fetch",
				vi.fn(async (url: string | URL | Request) => siteDown()(url)),
			);
			await expect(checkForNewPiVersion("1.6.0")).resolves.toMatchObject({ version: "1.6.1" });

			vi.stubGlobal(
				"fetch",
				vi.fn(async () => new Response("", { status: 500 })),
			);
			await expect(getLatestPiRelease("1.6.0")).resolves.toBeUndefined();
			await expect(checkForNewPiVersion("1.6.0")).resolves.toBeUndefined();
		});
	});

	it("an explicit update ignores OPENABCODE_SKIP_VERSION_CHECK but not offline mode", async () => {
		const fetchMock = vi.fn(async () => Response.json({ version: "1.7.0" }));
		vi.stubGlobal("fetch", fetchMock);

		process.env.OPENABCODE_SKIP_VERSION_CHECK = "1";
		await expect(getLatestPiRelease("1.6.0")).resolves.toBeUndefined();
		await expect(requireLatestPiRelease("1.6.0")).resolves.toEqual({ version: "1.7.0" });

		process.env.OPENABCODE_OFFLINE = "1";
		fetchMock.mockClear();
		await expect(requireLatestPiRelease("1.6.0")).rejects.toThrow("offline mode is on");
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
