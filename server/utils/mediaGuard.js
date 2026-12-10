// SSRF GUARD (Fix #5): user-supplied media URLs sirf Cloudinary se —
// pehle koi bhi public URL (ya internal address jaise 169.254.169.254,
// localhost, 127.0.0.1) server-side fetch ho sakta tha — ye SSRF attack
// ka darwaza hota hai. Media uploads hamesha Cloudinary pe hote hain
// (upload.js), to https + res.cloudinary.com allowlist kaafi hai.
const ALLOWED_MEDIA_HOSTS = new Set(["res.cloudinary.com"])

export function assertSafeMediaUrl(rawUrl, label = "Media") {
  const urlStr = String(rawUrl || "").trim()
  if (!urlStr) return // image/video nahi hai — text-only post, allowed

  let parsed
  try {
    parsed = new URL(urlStr)
  } catch {
    throw new Error(`${label} URL invalid hai`)
  }

  if (parsed.protocol !== "https:") {
    throw new Error(`${label} URL https hona chahiye`)
  }

  if (!ALLOWED_MEDIA_HOSTS.has(parsed.hostname)) {
    throw new Error(
      `${label} sirf Cloudinary (res.cloudinary.com) se ho sakti hai — file dobara upload karein`,
    )
  }
}
