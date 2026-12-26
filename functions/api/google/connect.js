
export async function onRequestPost(context) {
  const { request, env } = context;

  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  };

  try {
    if (new URL(request.url).origin !== "https://tuber-guide-crm.pages.dev") {
      return new Response(
        JSON.stringify({ error: "Invalid website origin." }),
        { status: 403, headers }
      );
    }

    const authorization = request.headers.get("Authorization");

    if (!authorization || !authorization.startsWith("Bearer ")) {
      return new Response(
        JSON.stringify({ error: "Please log in again." }),
        { status: 401, headers }
      );
    }

    const accessToken = authorization.substring(7);

    // Verify the creator's TUBER GUIDE login.
    const authResponse = await fetch(
      `${env.SUPABASE_URL}/auth/v1/user`,
      {
        headers: {
          "apikey": env.SUPABASE_ANON_KEY,
          "Authorization": `Bearer ${accessToken}`
        }
      }
    );

    if (!authResponse.ok) {
      return new Response(
        JSON.stringify({ error: "Your login session is invalid." }),
        { status: 401, headers }
      );
    }

    const user = await authResponse.json();

    // Confirm this account belongs to a registered creator.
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
        "apikey": env.SUPABASE_ANON_KEY,
        "Authorization": `Bearer ${accessToken}`
      }
    });

    if (!creatorResponse.ok) {
      throw new Error("Could not verify creator account.");
    }

    const creators = await creatorResponse.json();

    if (!creators.length) {
      return new Response(
        JSON.stringify({ error: "Creator account not found." }),
        { status: 403, headers }
      );
    }

    // Generate a one-time OAuth state.
    const state = crypto.randomUUID();

    await env.GOOGLE_TOKENS.put(
      `oauth-state:${state}`,
      JSON.stringify({
        userId: user.id,
        creatorId: creators[0].id
      }),
      { expirationTtl: 600 }
    );

    // Request YouTube channel and analytics permissions.
    const scopes = [
      "openid",
      "email",
      "profile",
      "https://www.googleapis.com/auth/youtube.readonly",
      "https://www.googleapis.com/auth/yt-analytics.readonly"
    ].join(" ");

    const googleUrl = new URL(
      "https://accounts.google.com/o/oauth2/v2/auth"
    );

    googleUrl.searchParams.set(
      "client_id",
      env.GOOGLE_CLIENT_ID
    );

    googleUrl.searchParams.set(
      "redirect_uri",
      "https://tuber-guide-crm.pages.dev/api/google/callback"
    );

    googleUrl.searchParams.set("response_type", "code");
    googleUrl.searchParams.set("scope", scopes);
    googleUrl.searchParams.set("access_type", "offline");
    googleUrl.searchParams.set("prompt", "consent select_account");
    googleUrl.searchParams.set("include_granted_scopes", "true");
    googleUrl.searchParams.set("state", state);

    return new Response(
      JSON.stringify({ url: googleUrl.toString() }),
      { status: 200, headers }
    );

  } catch (error) {
    return new Response(
      JSON.stringify({
        error: "Unable to start Google connection. Please try again."
      }),
      { status: 500, headers }
    );
  }
}
