import { compare, valid } from "semver";
import { PACKAGE_NAME } from "../config.ts";
import { getOpenABCodeUserAgent } from "./openabcode-user-agent.ts";

const LATEST_VERSION_URL = "https://openabcode.com/api/latest-version";
/** Where the package is published; used when the OpenABCode site cannot answer. */
const NPM_LATEST_URL = `https://registry.npmjs.org/${PACKAGE_NAME.replace("/", "%2f")}/latest`;
const DEFAULT_VERSION_CHECK_TIMEOUT_MS = 10000;

export interface LatestPiRelease {
	version: string;
	packageName?: string;
	note?: string;
}

export function comparePackageVersions(leftVersion: string, rightVersion: string): number | undefined {
	const left = valid(leftVersion.trim());
	const right = valid(rightVersion.trim());
	if (!left || !right) {
		return undefined;
	}
	return compare(left, right);
}

export function isNewerPackageVersion(candidateVersion: string, currentVersion: string): boolean {
	const comparison = comparePackageVersions(candidateVersion, currentVersion);
	if (comparison !== undefined) {
		return comparison > 0;
	}
	return candidateVersion.trim() !== currentVersion.trim();
}

interface VersionCheckOptions {
	timeoutMs?: number;
}

/** The release metadata the OpenABCode site returns for /api/latest-version. */
function parseSiteRelease(data: unknown): LatestPiRelease {
	const { packageName, version, note } = (data ?? {}) as { packageName?: unknown; version?: unknown; note?: unknown };
	if (typeof version !== "string" || !version.trim()) throw new Error("response has no version");
	return {
		version: version.trim(),
		...(typeof packageName === "string" && packageName.trim() ? { packageName: packageName.trim() } : {}),
		...(typeof note === "string" && note.trim() ? { note: note.trim() } : {}),
	};
}

/** The npm registry's metadata of the `latest` dist-tag of this package. */
function parseNpmRelease(data: unknown): LatestPiRelease {
	const { version } = (data ?? {}) as { version?: unknown };
	if (typeof version !== "string" || !version.trim()) throw new Error("response has no version");
	return { version: version.trim(), packageName: PACKAGE_NAME };
}

async function fetchRelease(
	url: string,
	currentVersion: string,
	timeoutMs: number,
	parse: (data: unknown) => LatestPiRelease,
): Promise<LatestPiRelease> {
	const response = await fetch(url, {
		headers: {
			"User-Agent": getOpenABCodeUserAgent(currentVersion),
			accept: "application/json",
		},
		signal: AbortSignal.timeout(timeoutMs),
	});
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	return parse(await response.json());
}

function failureReason(error: unknown): string {
	if (error instanceof Error && error.name === "TimeoutError") return "timed out";
	return error instanceof Error ? error.message : String(error);
}

/**
 * Look up the latest release: the OpenABCode site first, then the npm registry when the site cannot
 * answer (the package is published there, so its `latest` tag is the same release). Throws an
 * error naming every source that failed. Unlike {@link getLatestPiRelease} this ignores
 * OPENABCODE_SKIP_VERSION_CHECK, because it backs commands the user asked for explicitly; offline
 * mode still applies.
 */
export async function requireLatestPiRelease(
	currentVersion: string,
	options: VersionCheckOptions = {},
): Promise<LatestPiRelease> {
	if (process.env.OPENABCODE_OFFLINE) {
		throw new Error("offline mode is on (--offline or OPENABCODE_OFFLINE)");
	}
	const timeoutMs = options.timeoutMs ?? DEFAULT_VERSION_CHECK_TIMEOUT_MS;
	try {
		return await fetchRelease(LATEST_VERSION_URL, currentVersion, timeoutMs, parseSiteRelease);
	} catch (siteError) {
		try {
			return await fetchRelease(NPM_LATEST_URL, currentVersion, timeoutMs, parseNpmRelease);
		} catch (npmError) {
			throw new Error(`openabcode.com: ${failureReason(siteError)}; npm registry: ${failureReason(npmError)}`);
		}
	}
}

/** The latest release for the startup update notice; undefined when checks are disabled or fail. */
export async function getLatestPiRelease(
	currentVersion: string,
	options: VersionCheckOptions = {},
): Promise<LatestPiRelease | undefined> {
	if (process.env.OPENABCODE_SKIP_VERSION_CHECK || process.env.OPENABCODE_OFFLINE) return undefined;
	try {
		return await requireLatestPiRelease(currentVersion, options);
	} catch {
		return undefined;
	}
}

export async function getLatestPiVersion(
	currentVersion: string,
	options: { timeoutMs?: number } = {},
): Promise<string | undefined> {
	return (await getLatestPiRelease(currentVersion, options))?.version;
}

export async function checkForNewPiVersion(currentVersion: string): Promise<LatestPiRelease | undefined> {
	try {
		const latestRelease = await getLatestPiRelease(currentVersion);
		if (latestRelease && isNewerPackageVersion(latestRelease.version, currentVersion)) {
			return latestRelease;
		}
		return undefined;
	} catch {
		return undefined;
	}
}
