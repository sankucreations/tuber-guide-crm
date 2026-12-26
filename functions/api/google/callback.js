
function redirectToDashboard(request, status) {
  const url = new URL(
    "/creator-dashboard.html",
    "https://tuber-guide-crm.pages.dev"
  );

  url.searchParams.set("google", status);

  return Response.redirect(url.toString(), 303);
}

function decodeBase64(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

async function encryptTokens(tokenData, secret) {
  const keyBytes = decodeBase64(secret);

  if (keyBytes.length !== 32) {
    throw new Error("Invalid encryption key configuration.");
  }

  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "AES-GCM" },
    false,
    ["encrypt"]
  );

  const iv = crypto.getRandomValues(new Uint8Array(12));

  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(JSON.stringify(tokenData))
  );

  const toBase64 = bytes =>
    btoa(String.fromCharCode(...new Uint8Array(bytes)));

  return JSON.stringify({
    version: 1,
    iv: toBase64(iv),
    ciphertext: toBase64(encrypted)
  });
}

export async function onRequestGet(context) {
  const { request, env } = context;

  try {
    const url = new URL(request.url);

    if (url.origin !== "https://tuber-guide-crm.pages.dev") {
      return redirectToDashboard(request, "error");
    }

    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const googleError = url.searchParams.get("error");

    if (googleError) {
      return redirectToDashboard(request, "denied");
    }

    if (!code || !state) {
      return redirectToDashboard(request, "error");
    }

    // Retrieve and consume the one-time OAuth state.
    const stateKey = `oauth-state:${state}`;

    const savedState = await env.GOOGLE_TOKENS.get(
      stateKey,
      "json"
    );

    if (!savedState) {
      return redirectToDashboard(request, "error");
    }

    await env.GOOGLE_TOKENS.delete(stateKey);

    // Exchange authorization code for Google tokens.
    const tokenResponse = await fetch(
      "https://oauth2.googleapis.com/token",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: new URLSearchParams({
          code,
          client_id: env.GOOGLE_CLIENT_ID,
          client_secret: env.GOOGLE_CLIENT_SECRET,
          redirect_uri:
            "https://tuber-guide-crm.pages.dev/api/google/callback",
          grant_type: "authorization_code"
        })
      }
    );

    if (!tokenResponse.ok) {
      throw new Error("Google token exchange failed.");
    }

    const tokens = await tokenResponse.json();

    if (!tokens.access_token || !tokens.refresh_token) {
      throw new Error("Google did not provide offline access.");
    }

    // Retrieve the connected Google account identity.
    const userResponse = await fetch(
      "https://openidconnect.googleapis.com/v1/userinfo",
      {
        headers: {
          Authorization: `Bearer ${tokens.access_token}`
        }
      }
    );

    if (!userResponse.ok) {
      throw new Error("Unable to verify Google account.");
    }

    const googleUser = await userResponse.json();

    if (!googleUser.sub || !googleUser.email) {
      throw new Error("Google account details are incomplete.");
    }

    // Retrieve the creator's YouTube channel.
    const channelResponse = await fetch(
      "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true",
      {
        headers: {
          Authorization: `Bearer ${tokens.access_token}`
        }
      }
    );

    if (!channelResponse.ok) {
      throw new Error("Unable to retrieve YouTube channel.");
    }

    const channelData = await channelResponse.json();
    const channel = channelData.items?.[0] || null;

    // Encrypt tokens before saving them in Workers KV.
    const tokenData = {
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
      token_type: tokens.token_type,
      scope: tokens.scope,
      expires_at: Date.now() + (tokens.expires_in * 1000)
    };

    const encryptedTokens = await encryptTokens(
      tokenData,
      env.GOOGLE_TOKEN_ENCRYPTION_KEY
    );

    // Save encrypted credentials under this creator's ID.
    await env.GOOGLE_TOKENS.put(
      `google-token:${savedState.creatorId}`,
      encryptedTokens
    );

    // Save non-secret connection information in Supabase.
    const connectionResponse = await fetch(
      `${env.SUPABASE_URL}/rest/v1/creator_google_connections?on_conflict=creator_id`,
      {
        method: "POST",
        headers: {
          "apikey": env.SUPABASE_SERVICE_ROLE_KEY,
          "Authorization": `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
          "Content-Type": "application/json",
          "Prefer": "resolution=merge-duplicates,return=minimal"
        },
        body: JSON.stringify({
          creator_id: savedState.creatorId,
          google_email: googleUser.email,
          google_user_id: googleUser.sub,
          youtube_channel_id: channel?.id || null,
          youtube_channel_title: channel?.snippet?.title || null,
          connection_status: "connected",
          connected_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        })
      }
    );

    if (!connectionResponse.ok) {
      // Do not leave encrypted tokens behind if metadata saving fails.
      await env.GOOGLE_TOKENS.delete(
        `google-token:${savedState.creatorId}`
      );

      throw new Error("Unable to save connection details.");
    }

    return redirectToDashboard(request, "success");

  } catch (error) {
    console.error("Google callback failed:", error.message);

    return redirectToDashboard(request, "error");
  }
}
