// youtubePost.js — YouTube Data API v3 publishing engine (Shorts support).
//
// Flow — RESUMABLE UPLOAD protocol (2 step):
//   1) POST /upload/youtube/v3/videos?uploadType=resumable — metadata JSON
//      bhejo, jawab ke "location" header mein session upload URL milta hai
//   2) PUT us URL pe poori video bytes — HTTP 200 pe video resource wapas,
//      uska id = video link (youtube.com/watch?v={id})
//
// SHORTS RULE: vertical video (9:16) AUR 3 minute se chhoti ho to YouTube
// khud usay Short bana deta hai — koi alag API call nahi hoti. Landscape
// ya lambi video normal upload lagegi. Isliye Create Post pe video upload
// zaroori hai (TikTok jaisa hi).
//
// PRIVACY NOTE: Google API audit se pehle YouTube uploads PRIVATE mode mein
// lock kar sakta hai (unverified API projects ka official rule). Control:
// YOUTUBE_PRIVACY_LEVEL env — "private" (default, audit-safe) | "unlisted" |
// "public" (audit ke baad).
//
// DEBUG BUILD: har step Vercel runtime logs mein print hota hai — tokens/URLs
// log NAHI hote (sirf status).

import { decryptSecret, encryptSecret } from "../utils/secureStore.js"
import { refreshGoogleToken } from "../utils/youtubeOAuth.js"
import { assertSafeMediaUrl } from "../utils/mediaGuard.js"

const UPLOAD_BASE = "https://www.googleapis.com/upload/youtube/v3/videos"

// 60MB cap — Vercel serverless 60s timeout ke andar safe (TikTok jaisa hi).
// Shorts 3 min x 1080p bhi iske andar aa jati hai.
export const MAX_VIDEO_BYTES = 60 * 1024 * 1024

// YouTube errors: { error: { errors: [{ reason, message }], message } } —
// user-friendly Roman Urdu messages common codes ke liye
function friendlyYoutubeError(error) {
  const reason = error?.errors?.[0]?.reason || error?.reason || ""
  const message = error?.message || "YouTube API error"
  if (reason === "quotaExceeded") {
    return "YouTube daily quota khatam (~6 uploads/din default quota) — kal try karo"
  }
  if (reason === "uploadLimitExceeded") {
    return "YouTube aaj ki upload limit cross ho gayi — kal try karo"
  }
  if (reason === "invalidParameterValue") {
    return "Video format YouTube ko accept nahi hua — MP4 (H.264) video use karo"
  }
  if (reason === "forbidden" || reason === "youtubeSignupRequired") {
    return "Is Google account pe YouTube channel nahi hai — channel wala account connect karo"
  }
  if (reason === "invalid_grant" || /invalid_grant/i.test(message)) {
    return "YouTube session expire ho gayi — Connected Accounts pe dobara connect karo"
  }
  return message
}

// Cloudinary URL extension se YouTube upload ka Content-Type nikaalo
function guessVideoMime(videoUrl) {
  const clean = String(videoUrl).split("?")[0].toLowerCase()
  if (clean.endsWith(".mov")) return "video/quicktime"
  if (clean.endsWith(".webm")) return "video/webm"
  return "video/mp4"
}

// Video ko Cloudinary se RAM mein download karo (buffer, streaming nahi)
async function downloadVideo(videoUrl) {
  // SSRF GUARD (Fix #5): sirf Cloudinary URLs — baaki sab reject
  assertSafeMediaUrl(videoUrl, "YouTube video")
  const res = await fetch(videoUrl)
  if (!res.ok) {
    throw new Error(
      `Video download fail hui (HTTP ${res.status}) — Cloudinary URL check karo`,
    )
  }
  const buffer = Buffer.from(await res.arrayBuffer())
  if (buffer.length === 0) {
    throw new Error("Video file khali hai")
  }
  if (buffer.length > MAX_VIDEO_BYTES) {
    throw new Error(
      `Video ${Math.round(buffer.length / (1024 * 1024))}MB hai — YouTube ke liye 60MB se chhoti video rakho`,
    )
  }
  return buffer
}

// Token helper — access token ~1 ghante mein expire hota hai. Expiry ke
// 10 minute andar ho to refresh_token se naya le lo. saveUser chained call
// hota hai (parallel publish mein mongoose ParallelSaveError se bachao).
export async function getFreshYoutubeToken(yp, saveUser = null) {
  const expiresAt = yp.expiresAt ? new Date(yp.expiresAt).getTime() : 0
  if (expiresAt && expiresAt - Date.now() > 10 * 60 * 1000) {
    return decryptSecret(yp.accessToken) // abhi fresh hai
  }
  if (!yp.refreshToken) {
    throw new Error(
      "YouTube token expire ho gaya aur refresh token nahi hai — Connected Accounts pe dobara connect karo",
    )
  }

  console.log("🔄 YouTube token refresh (publish se pehle)")
  const refreshed = await refreshGoogleToken(decryptSecret(yp.refreshToken))
  yp.accessToken = encryptSecret(refreshed.accessToken)
  yp.refreshToken = encryptSecret(refreshed.refreshToken)
  yp.expiresAt = new Date(Date.now() + refreshed.expiresIn * 1000)
  if (saveUser) await saveUser()

  return refreshed.accessToken
}

// Main publish — return: { videoId, url, privacyStatus }
export async function publishToYoutube({
  videoUrl,
  title,
  description,
  creds,
}) {
  const { accessToken } = creds
  const privacyStatus =
    creds.privacyStatus || process.env.YOUTUBE_PRIVACY_LEVEL || "private"
  if (!accessToken) {
    throw new Error("YouTube access token nahi mila")
  }
  if (!videoUrl) {
    throw new Error(
      "YouTube Shorts ke liye video zaroori hai — Create Post pe video upload karo (sirf image kaafi nahi)",
    )
  }

  const startedAt = Date.now()
  console.log(`📤 YouTube publish start — privacy: ${privacyStatus}`)

  // 1) Video download
  const buffer = await downloadVideo(videoUrl)
  const size = buffer.length
  console.log(
    `📤 YouTube video download ho gayi — ${Math.round(size / 1024)} KB`,
  )

  // YouTube limits: title max 100, description max 5000 chars.
  // Caption ki pehli line title banti hai, poori caption description.
  const caption = String(title || "").trim()
  const firstLine = caption.split(/\r?\n/)[0] || ""
  const rawTitle = (firstLine || "My new Short").slice(0, 100)
  const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s)

  // 2) Resumable session init — metadata JSON, location header mein upload URL
  const initRes = await fetch(
    `${UPLOAD_BASE}?uploadType=resumable&part=snippet,status`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Length": String(size),
        "X-Upload-Content-Type": guessVideoMime(videoUrl),
      },
      body: JSON.stringify({
        snippet: {
          title: clip(rawTitle, 100),
          description: clip(String(description || rawTitle), 5000),
          categoryId: "22", // People & Blogs — sab ke liye safe default
        },
        status: {
          privacyStatus,
          selfDeclaredMadeForKids: false,
        },
      }),
    },
  )
  if (!initRes.ok) {
    const err = await initRes.json().catch(() => ({}))
    console.log(
      `📤 YouTube init fail — HTTP ${initRes.status} | ${JSON.stringify(err).slice(0, 200)}`,
    )
    throw new Error(friendlyYoutubeError(err))
  }
  const uploadUrl = initRes.headers.get("location")
  console.log(
    `📤 YouTube init OK — uploadUrl: ${uploadUrl ? "MILA" : "NAHI MILA"}`,
  )
  if (!uploadUrl) {
    throw new Error(
      "YouTube ne upload session URL nahi diya — thodi der baad dobara try karo",
    )
  }

  // 3) Video bytes PUT — session URL pehle se authorized hai
  const putRes = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      "Content-Type": guessVideoMime(videoUrl),
      "Content-Length": String(size),
    },
    body: buffer,
  })
  const putJson = await putRes.json().catch(() => ({}))
  if (!putRes.ok || !putJson?.id) {
    console.log(
      `📤 YouTube PUT fail — HTTP ${putRes.status} | ${JSON.stringify(putJson).slice(0, 200)}`,
    )
    throw new Error(friendlyYoutubeError(putJson))
  }

  const videoId = String(putJson.id)
  const url = `https://www.youtube.com/watch?v=${videoId}`
  console.log(
    `✅ YouTube publish khatam — videoId: ${videoId} (${Math.round((Date.now() - startedAt) / 1000)}s)`,
  )
  return { videoId, url, privacyStatus }
}
