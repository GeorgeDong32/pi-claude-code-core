/** A path in comparison form: forward slashes everywhere, and on win32 (a
 * case-insensitive filesystem by default) lower case. */
export function normalizePathForCompare(p: string, platform: NodeJS.Platform): string {
	const slashes = p.replace(/\\/g, "/");
	return platform === "win32" ? slashes.toLowerCase() : slashes;
}

export function samePath(a: string, b: string, platform: NodeJS.Platform = process.platform): boolean {
	return normalizePathForCompare(a, platform) === normalizePathForCompare(b, platform);
}

export function isInsideDir(path: string, dir: string, platform: NodeJS.Platform = process.platform): boolean {
	const target = normalizePathForCompare(path, platform);
	const base = normalizePathForCompare(dir, platform).replace(/\/+$/, "");
	if (target === base || base === "") return true;
	return target.startsWith(`${base}/`);
}
