// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Detects whether a URL belongs to a known social video platform so the importer
 * can choose the appropriate extraction strategy.
 */
export type SocialPlatform = "youtube" | "tiktok" | "instagram" | "unknown";

// Dishdown: core has no URL global (no DOM or Node lib), so the host is read
// with a pattern: scheme, optional user info, then the host up to a port or path.
const HOST_RE = /^[a-z][a-z\d+.-]*:\/\/(?:[^@/?#]*@)?([^:/?#]+)/i;

export function detectPlatform(url: string): SocialPlatform {
	const hostname = HOST_RE.exec(url.trim())?.[1]?.toLowerCase();
	if (!hostname) return "unknown";
	if (hostname === "youtube.com" || hostname === "www.youtube.com" || hostname === "m.youtube.com" || hostname === "youtu.be") {
		return "youtube";
	}
	if (hostname.includes("tiktok.com")) return "tiktok";
	if (hostname.includes("instagram.com")) return "instagram";
	return "unknown";
}
