
export async function onRequest(context) {
  const { request, env } = context;

  if (request.method !== "GET") {
    return new Response("Method not allowed", { status: 405 });
  }

  const url = new URL(request.url);
  const query = url.searchParams.get("q")?.trim();
  const pageToken = url.searchParams.get("pageToken");

  if (!query) {
    return Response.json(
      { error: "Please enter a search keyword or YouTube link." },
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
    // Detect a YouTube video ID from a pasted link
    function getVideoId(input) {
      try {
        const parsed = new URL(input);
        const host = parsed.hostname.replace(/^www\./, "");

        if (host === "youtu.be") {
          return parsed.pathname.split("/").filter(Boolean)[0] || null;
        }

        if (
          host === "youtube.com" ||
          host === "m.youtube.com" ||
          host === "music.youtube.com" ||
          host === "youtube-nocookie.com"
        ) {
          const videoId = parsed.searchParams.get("v");

          if (videoId) return videoId;

          const match = parsed.pathname.match(
            /^\/(shorts|embed|live|v)\/([^/?]+)/
          );

          return match ? match[2] : null;
        }

        return null;
      } catch {
        return null;
      }
    }

    const videoId = getVideoId(query);

    // If a video link was pasted, retrieve that exact video
    if (videoId) {
      const videoUrl = new URL(
        "https://www.googleapis.com/youtube/v3/videos"
      );

      videoUrl.search = new URLSearchParams({
        part: "snippet",
        id: videoId,
        key: env.YOUTUBE_API_KEY
      });

      const response = await fetch(videoUrl.toString());
      const data = await response.json();

      if (!response.ok) {
        return Response.json(
          { error: data.error?.message || "Unable to retrieve this video." },
          { status: response.status }
        );
      }

      return Response.json({
        items: (data.items || []).map(item => ({
          id: { videoId: item.id },
          snippet: item.snippet
        })),
        nextPageToken: null,
        prevPageToken: null,
        pageInfo: data.pageInfo || {}
      });
    }

    // Otherwise, perform the normal keyword search
    const youtubeUrl = new URL(
      "https://www.googleapis.com/youtube/v3/search"
    );

    const params = {
      part: "snippet",
      type: "video",
      maxResults: "12",
      q: query,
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
        { error: data.error?.message || "YouTube search failed." },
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
