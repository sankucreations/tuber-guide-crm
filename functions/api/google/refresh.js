
function decodeBase64(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}

function encodeBase64(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

async function getEncryptionKey(secret) {
  const raw = decodeBase64(secret);

  if (raw.length !== 32) {
    throw new Error("Invalid encryption key.");
  }

  return crypto.subtle.importKey(
    "raw",
    raw,
    { name: "AES-GCM" },
    false,
    ["decrypt", "encrypt"]
  );
}

async function decryptTokens(encrypted, key) {
  const saved = JSON.parse(encrypted);

  if (saved.version !== 1) {
    throw new Error("Unsupported token format.");
  }

  const decrypted = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: decodeBase64(saved.iv)
    },
    key,
    decodeBase64(saved.ciphertext)
  );

  return JSON.parse(
    new TextDecoder().decode(decrypted)
  );
}

async function encryptTokens(data, key) {
  const iv = crypto.getRandomValues(new Uint8Array(12));

  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(JSON.stringify(data))
  );

  return JSON.stringify({
    version: 1,
    iv: encodeBase64(iv),
    ciphertext: encodeBase64(encrypted)
  });
}

export async function onRequestPost({ request, env }) {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  };

  try {
    if (new URL(request.url).origin !==
        "https://tuber-guide-crm.pages.dev") {
      return new Response(
        JSON.stringify({ error: "Invalid origin." }),
        { status: 403, headers }
      );
    }

    const authorization = request.headers.get("Authorization");

    if (!authorization?.startsWith("Bearer ")) {
      return new Response(
        JSON.stringify({ error: "Please log in again." }),
        { status: 401, headers }
      );
    }

    const accessToken = authorization.substring(7);

    // Verify the current TUBER GUIDE user.
    const authResponse = await fetch(
      `${env.SUPABASE_URL}/auth/v1/user`,
      {
        headers: {
          apikey: env.SUPABASE_ANON_KEY,
          Authorization: `Bearer ${accessToken}`
        }
      }
    );

    if (!authResponse.ok) {
      return new Response(
        JSON.stringify({ error: "Invalid login session." }),
        { status: 401, headers }
      );
    }

    const user = await authResponse.json();

    // Find the creator linked to this login.
    const creatorUrl = new URL(
      `${env.SUPABASE_URL}/rest/v1/creators`
    );

    creatorUrl.searchParams.set(
      "auth_user_id",
      `eq.${user.id}`
    );
    creatorUrl.searchParams.set("select", "id");
    creatorUrl.searchParams.set("limit", "1");

    const creatorResponse = await fetch(creatorUrl, {
      headers: {
        apikey: env.SUPABASE_ANON_KEY,
        Authorization: `Bearer ${accessToken}`
      }
    });

    if (!creatorResponse.ok) {
      throw new Error("Creator verification failed.");
    }

    const creators = await creatorResponse.json();

    if (!creators.length) {
      return new Response(
        JSON.stringify({ error: "Creator not found." }),
        { status: 403, headers }
      );
    }

    const creatorId = creators[0].id;
    const storageKey = `google-token:${creatorId}`;

    const encrypted = await env.GOOGLE_TOKENS.get(storageKey);

    if (!encrypted) {
      return new Response(
        JSON.stringify({ error: "Google account is not connected." }),
        { status: 404, headers }
      );
    }

    const key = await getEncryptionKey(
      env.GOOGLE_TOKEN_ENCRYPTION_KEY
    );

    const savedTokens = await decryptTokens(encrypted, key);

    if (!savedTokens.refresh_token) {
      throw new Error("Google refresh token is missing.");
    }

    // Ask Google for a new access token.
    const refreshResponse = await fetch(
      "https://oauth2.googleapis.com/token",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: new URLSearchParams({
          client_id: env.GOOGLE_CLIENT_ID,
          client_secret: env.GOOGLE_CLIENT_SECRET,
          refresh_token: savedTokens.refresh_token,
          grant_type: "refresh_token"
        })
      }
    );

    const refreshed = await refreshResponse.json();

    if (!refreshResponse.ok || !refreshed.access_token) {
      throw new Error("Google token refresh failed.");
    }

    const updatedTokens = {
      ...savedTokens,
      access_token: refreshed.access_token,
      expires_at: Date.now() + (refreshed.expires_in * 1000)
    };

    // Keep the refresh token encrypted in KV.
    await env.GOOGLE_TOKENS.put(
      storageKey,
      await encryptTokens(updatedTokens, key)
    );

    return new Response(
      JSON.stringify({
        success: true,
        message: "Google connection refreshed."
      }),
      { status: 200, headers }
    );

  } catch (error) {
    console.error("Google refresh error:", error.message);

    return new Response(
      JSON.stringify({
        error: "Unable to refresh Google connection."
      }),
      { status: 500, headers }
    );
  }
}
