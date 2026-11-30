// youtubeOAuth.js — Google OAuth 2.0 (YouTube Data API v3) 1-click connect.
// TikTok ke OAuth jaisa hi pattern: signed state cookie (HMAC-SHA256,
// JWT_SECRET se), code → token exchange → channel profile. 100% free —
// sirf Google Cloud project ke OAuth Client ID/Secret env vars chahiye
// (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET Vercel mein).
//
// Docs:
//   OAuth web-server: developers.google.com/identity/protocols/oauth2/web-server
//   Resumable upload: developers.google.com/youtube/v3/guides/using_resumable_upload_protocol
//   Videos.insert:    developers.google.com/youtube/v3/docs/videos/insert
//
// SCOPE NOTE: youtube.upload = video publish (sensitive scope), youtube.readonly
// = channel profile (naam/avatar). Testing mode ke app mein sirf TEST USERS
// (OAuth consent screen > Test users wale Gmail) authorize kar sakte hain —
// apna Gmail add kar lena.
// PRIVACY NOTE: Google API audit se pehle YouTube uploads PRIVATE mode mein
// lock kar sakta hai (YouTube policy) — audit ke baad YOUTUBE_PRIVACY_LEVEL=public.

import crypto from "node:crypto"
import {
  serializeStateCookie,
  parseStateCookie,
  clearedStateCookie,
} from "./metaOAuth.js"

const AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth"
const TOKEN_URL = "https://oauth2.googleapis.com/token"
const CHANNELS_URL = "https://www.googleapis.com/youtube/v3/channels"

// upload = video publish | readonly = channel profile (naam/avatar)
export const GOOGLE_SCOPES =
  "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly"

export function getGoogleConfig() {
  const clientId = process.env.GOOGLE_CLIENT_ID
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET
  if (!clientId || !clientSecret) return null
  return { clientId, clientSecret }
}

export function getGoogleRedirectUri() {
  const base = process.env.APP_URL || "http://localhost:5000"
  return `${base.replace(/\/$/, "")}/api/platforms/youtube/oauth/callback`
}

export function createState() {
  return crypto.randomBytes(16).toString("hex")
}

// access_type=offline + prompt=consent — Google refresh_token TABHI deta hai
// jab user consent screen dekhta hai. Iske baghair sirf 1 ghante ka access
// token milta aur refresh kabhi nahi hota.
export function buildGoogleAuthorizeUrl({ state }) {
  const params = new URLSearchParams({
    client_id: getGoogleConfig()?.clientId || "",
    redirect_uri: getGoogleRedirectUri(),
    response_type: "code",
    scope: GOOGLE_SCOPES,
    access_type: "offline",
    prompt: "consent",
    state,
  })
  return `${AUTHORIZE_URL}?${params.toString()}`
}

// State cookie — metaOAuth ke generic signed-cookie helpers reuse (HMAC-SHA256,
// JWT_SECRET se sign, 10 min valid). Format sab OAuth flows jaisa hi.
export function serializeYoutubeCookie(data) {
  return serializeStateCookie("youtube_oauth", data)
}

export function parseYoutubeCookie(cookieHeader) {
  return parseStateCookie(cookieHeader, "youtube_oauth")
}

export function clearedYoutubeCookie() {
  return clearedStateCookie("youtube_oauth")
}

// Token endpoint shared helper — Google jawab:
//   success: { access_token, expires_in, refresh_token?, scope, token_type, id_token }
//   error:   { error, error_description }
async function tokenRequest(formParams) {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(formParams).toString(),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.access_token) {
    throw new Error(
      data.error_description ||
        data.error ||
        data.message ||
        `Google OAuth error ${res.status}`,
    )
  }
  return data
}

// Authorization code → access token (~1 ghanta) + refresh token (long-term,
// jab tak user revoke na kare)
export async function exchangeGoogleCode({ code }) {
  const { clientId, clientSecret } = getGoogleConfig() || {}
  return tokenRequest({
    client_id: clientId || "",
    client_secret: clientSecret || "",
    code: String(code),
    grant_type: "authorization_code",
    redirect_uri: getGoogleRedirectUri(),
  })
}

// Refresh token se naya access token — access token 1 ghante mein expire
// hota hai, publish se pehle expiry qareeb ho to ye chalta hai.
// Normalized return: { accessToken, refreshToken, expiresIn }
export async function refreshGoogleToken(refreshToken) {
  const { clientId, clientSecret } = getGoogleConfig() || {}
  const data = await tokenRequest({
    client_id: clientId || "",
    client_secret: clientSecret || "",
    grant_type: "refresh_token",
    refresh_token: String(refreshToken),
  })
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || refreshToken,
    expiresIn: data.expires_in || 3600,
  }
}

// Channel profile — naam + avatar (publish ke baad card pe dikhata hai).
// CHANNELS FIX: ye function AB KABHI THROW NAHI KARTA — readonly scope ya
// channel na mile to default profile (token exchange se access token mil
// hi jata hai, connect ka maqsad pura hota hai — TikTok jaisa hi).
export async function fetchYouTubeChannel(accessToken) {
  const profile = {
    channelId: "",
    channelTitle: "YouTube Channel",
    avatarUrl: "",
  }
  try {
    const url = `${CHANNELS_URL}?part=snippet&mine=true`
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    const data = await res.json().catch(() => ({}))
    const item = data?.items?.[0]
    if (res.ok && item) {
      profile.channelId = item.id || ""
      profile.channelTitle = item.snippet?.title || profile.channelTitle
      profile.avatarUrl = item.snippet?.thumbnails?.default?.url || ""
    }
  } catch {
    // profile na mila — connect phir bhi successful, koi crash nahi
  }
  return profile
}
