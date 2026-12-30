// GitHub rate limit (403) for GitHub; others fail with 500.
export default (url) => url.includes("api.github.com") ? new Response(JSON.stringify({ message: "API rate limit exceeded" }), { status: 403 }) : new Response("oops", { status: 500 });
