// Unknown accounts everywhere.
export default (url) => url.includes("bsky") ? new Response(JSON.stringify({ error: "InvalidRequest", message: "Profile not found" }), { status: 400 }) : new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
