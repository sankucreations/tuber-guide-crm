
export async function onRequest(context) {
  const { request, env } = context;

  if (request.method !== "GET") {
    return new Response("Method not allowed", {
      status: 405
    });
  }

  const url = new URL(request.url);
  const query = url.searchParams.get("q");
  const pageToken = url.searchParams.get("pageToken");

  if (!query || !query.trim()) {
    return Response.json(
      { error: "Please enter a search keyword." },
      { status: 400 }
    );
  }

  if (!env.YOUTUBE_API_KEY) {
    return Response.json(
      { error: "YouTube API key is not configured." },
      { status: 500 }
    );
  }

  try {
    const youtubeUrl = new URL(
      "https://www.googleapis.com/youtube/v3/search"
    );

    const params = {
      part: "snippet",
      type: "video",
      maxResults: "12",
      q: query.trim(),
      key: env.YOUTUBE_API_KEY
    };

    if (pageToken) {
      params.pageToken = pageToken;
    }

    youtubeUrl.search = new URLSearchParams(params);

    const response = await fetch(youtubeUrl.toString());
    const data = await response.json();

    if (!response.ok) {
      return Response.json(
        {
          error: data.error?.message || "YouTube search failed."
        },
        { status: response.status }
      );
    }

    return Response.json({
      items: data.items || [],
      nextPageToken: data.nextPageToken || null,
      prevPageToken: data.prevPageToken || null,
      pageInfo: data.pageInfo || {}
    });
    
  } catch (error) {
    return Response.json(
      { error: "Unable to connect to YouTube." },
      { status: 500 }
    );
  }
}
