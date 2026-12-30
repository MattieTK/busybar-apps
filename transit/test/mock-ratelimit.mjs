// Rate limited: 429.
export default (url) => url.includes("api.tfl.gov.uk") ? new Response(JSON.stringify({ message: "Too many requests" }), { status: 429 }) : null;
