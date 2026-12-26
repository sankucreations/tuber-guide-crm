
export async function onRequestGet({ request, env }) {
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

    const connectionUrl = new URL(
      `${env.SUPABASE_URL}/rest/v1/creator_google_connections`
    );

    connectionUrl.searchParams.set(
      "creator_id",
      `eq.${creators[0].id}`
    );
    connectionUrl.searchParams.set(
      "select",
      "google_email,youtube_channel_id,youtube_channel_title,connection_status,connected_at"
    );
    connectionUrl.searchParams.set("limit", "1");

    const connectionResponse = await fetch(connectionUrl, {
      headers: {
        apikey: env.SUPABASE_ANON_KEY,
        Authorization: `Bearer ${accessToken}`
      }
    });

    if (!connectionResponse.ok) {
      throw new Error("Connection lookup failed.");
    }

    const connections = await connectionResponse.json();
    const connection = connections[0] || null;

    return new Response(
      JSON.stringify({
        connected: connection?.connection_status === "connected",
        connection: connection
      }),
      { status: 200, headers }
    );

  } catch (error) {
    console.error("Google status error:", error.message);

    return new Response(
      JSON.stringify({
        error: "Unable to check Google connection."
      }),
      { status: 500, headers }
    );
  }
}
