// ESPN failing: 503 on every request.
export default (url) => url.includes("espn.com") ? new Response("upstream error", { status: 503 }) : null;
