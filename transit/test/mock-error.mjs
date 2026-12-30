// TfL down: 503 for everything.
export default (url) => url.includes("api.tfl.gov.uk") ? new Response("Service Unavailable", { status: 503 }) : null;
