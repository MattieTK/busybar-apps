// Rush hour at Oxford Circus + a disrupted line status.
import { chunked, rushHour, status, prediction } from "./fixtures.mjs";
export default (url) => {
  if (!url.includes("api.tfl.gov.uk")) return null;
  const body = rushHour();
  console.error(`[mock] ${url.split("?")[0]} -> ${body.length} predictions, ${JSON.stringify(body).length} bytes`);
  if (url.includes("/Status")) {
    const ids = url.match(/Line\/([^/]+)\/Status/)[1].split(",");
    return status(ids, {
      central: { statusSeverity: 9, statusSeverityDescription: "Minor Delays", reason: "Central Line: Minor delays between White City and Liverpool Street due to an earlier signal failure." },
      bakerloo: { statusSeverity: 6, statusSeverityDescription: "Severe Delays", reason: "Bakerloo Line: Severe delays while we fix a faulty train at Queen's Park." },
    });
  }
  if (url.includes("/StopPoint/490")) return chunked([0, 1, 2, 3].map((k) => ({ ...prediction(k, ["25", "n207", "390", "elizabeth"][k], "x", ["Ilford", "Uxbridge", "Victoria", "Abbey Wood"][k], "OP", "outbound", 60 + k * 170, "Oxford Circus Station") })));
  return chunked(body);
};
