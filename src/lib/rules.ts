// Shared validation rules (client + server). Sources: Upload-Post docs (character limits,
// video requirements), checked 2026-12-09.
export const PLATFORMS = ["yt", "ig", "tt"] as const;
export type Platform = (typeof PLATFORMS)[number];
export const PLATFORM_LABEL: Record<Platform, string> = { yt: "YouTube", ig: "Instagram", tt: "TikTok" };

export const LIMITS = {
  captionIg: 2200,
  captionTtUtf16: 2200, // TikTok counts UTF-16 units: an emoji = 2
  ytTitle: 100,
  ytDescription: 5000,
  igMaxBytes: 300 * 1024 * 1024,
  maxBytes: 1024 * 1024 * 1024, // bucket cap
  minSeconds: 3,
  ytShortsMaxSeconds: 180,
  heavyBitrateMbps: 15,
};

export type Issue = { level: "error" | "warn"; msg: string };

/** `comment X` / `comment "X"` → ["X"]. Keywords compared case-insensitively. */
export function captionKeywords(caption: string): string[] {
  const out = new Set<string>();
  for (const m of caption.matchAll(/\bcomment\s+["“'‘]?([A-Za-z0-9_]{2,30})["”'’]?/gi)) out.add(m[1].toUpperCase());
  return [...out];
}

export function checkPost(p: {
  title: string;
  caption: string;
  platforms: Platform[];
  sizeBytes?: number | null;
  width?: number | null;
  height?: number | null;
  durationS?: number | null;
  knownKeywords?: string[];
}): Issue[] {
  const issues: Issue[] = [];
  const has = (x: Platform) => p.platforms.includes(x);
  if (has("ig") && p.caption.length > LIMITS.captionIg) issues.push({ level: "error", msg: `Caption is ${p.caption.length} chars; Instagram max is ${LIMITS.captionIg}.` });
  if (has("tt") && p.caption.length > LIMITS.captionTtUtf16) issues.push({ level: "error", msg: `Caption is ${p.caption.length} UTF-16 units; TikTok max is ${LIMITS.captionTtUtf16} (emoji count as 2).` });
  if (has("yt")) {
    if (!p.title.trim()) issues.push({ level: "error", msg: "YouTube needs a title." });
    if (p.title.length > LIMITS.ytTitle) issues.push({ level: "error", msg: `Title is ${p.title.length} chars; YouTube max is ${LIMITS.ytTitle}.` });
    if (p.caption.length > LIMITS.ytDescription) issues.push({ level: "error", msg: `Caption exceeds YouTube's ${LIMITS.ytDescription}-char description limit.` });
  }
  if (p.sizeBytes != null) {
    if (has("ig") && p.sizeBytes > LIMITS.igMaxBytes) issues.push({ level: "error", msg: `Video is ${mb(p.sizeBytes)} MB; Instagram max is 300 MB. Re-export at 1080×1920, ~10 Mbps.` });
    if (p.durationS && p.durationS > 0) {
      const mbps = (p.sizeBytes * 8) / p.durationS / 1e6;
      if (mbps > LIMITS.heavyBitrateMbps) issues.push({ level: "warn", msg: `Bitrate ~${mbps.toFixed(0)} Mbps is heavier than needed; platforms re-encode to ~1080p anyway.` });
    }
  }
  if (p.durationS != null) {
    if (p.durationS < LIMITS.minSeconds) issues.push({ level: "error", msg: "Video shorter than 3 s." });
    if (has("yt") && p.durationS > LIMITS.ytShortsMaxSeconds) issues.push({ level: "warn", msg: "Longer than 3 min: YouTube will treat it as a regular video, not a Short." });
  }
  if (p.width && p.height && Math.abs(p.width / p.height - 9 / 16) > 0.02) {
    issues.push({ level: "warn", msg: `Video is ${p.width}×${p.height}, not 9:16.` });
  }
  if (p.knownKeywords) {
    const known = new Set(p.knownKeywords.map((k) => k.toUpperCase()));
    for (const k of captionKeywords(p.caption)) {
      if (!known.has(k)) issues.push({ level: "warn", msg: `Caption says "comment ${k}" but ${k} isn't in your ManyChat keywords.` });
    }
  }
  return issues;
}

const mb = (b: number) => (b / 1024 / 1024).toFixed(0);
