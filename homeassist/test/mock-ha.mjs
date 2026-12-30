// A small simulated Home Assistant for the emulator's --mock.
//
//   node emulator/emu.mjs homeassist --mock homeassist/test/mock-ha.mjs \
//     --set base_url=http://ha.mock:8123 --set token=mock-token --set entities=light.living_room,...
//
// - Any host other than ha.mock passes through to the network, except hosts containing "unreachable",
//   which fail like a dead LAN address.
// - Authorization must be "Bearer mock-token" (else 401, like HA).
// - GET /api/states/<id> returns HA-shaped state objects (404 {"message":"Entity not found."} otherwise).
// - POST /api/services/<domain>/<service> mutates the state (toggle, lock/unlock, cover open/close with an
//   "opening" phase, scene/script/button) and answers with the changed states, like HA does.
// - Sensors drift a little on every read. HA_MOCK=slow delays every answer by 9 s; HA_MOCK=error500 answers 500;
//   HA_MOCK=dropout answers the first 3 requests, then behaves like an unplugged server.
const MODE = process.env.HA_MOCK || "";
let requests = 0;
const TOKEN = "mock-token";
const iso = (t = Date.now()) => new Date(t).toISOString();

const states = {
  "sun.sun": { state: "above_horizon", attributes: { next_rising: iso(Date.now() + 9 * 3600e3), next_setting: iso(Date.now() + 3 * 3600e3 + 17 * 60e3), elevation: 21.4, azimuth: 201.3, friendly_name: "Sun" } },
  "light.living_room": { state: "on", attributes: { supported_color_modes: ["color_temp", "xs"], color_mode: "color_temp", brightness: 178, color_temp_kelvin: 2700, friendly_name: "Living Room Lamp", supported_features: 40 } },
  "switch.coffee_maker": { state: "off", attributes: { device_class: "outlet", friendly_name: "Coffee Maker" } },
  "sensor.outdoor_temperature": { state: "12.4", attributes: { state_class: "measurement", unit_of_measurement: "°C", device_class: "temperature", friendly_name: "Outdoor Temperature" } },
  "sensor.living_room_humidity": { state: "47", attributes: { state_class: "measurement", unit_of_measurement: "%", device_class: "humidity", friendly_name: "Living Room Humidity" } },
  "sensor.house_power": { state: "1534.27", attributes: { state_class: "measurement", unit_of_measurement: "W", device_class: "power", friendly_name: "House Power" } },
  "sensor.phone_battery": { state: "12", attributes: { unit_of_measurement: "%", device_class: "battery", friendly_name: "Pixel Battery" } },
  "sensor.air_quality": { state: "8.3", attributes: { unit_of_measurement: "µg/m³", device_class: "pm25", friendly_name: "Bedroom PM2.5" } },
  "binary_sensor.front_door": { state: "off", attributes: { device_class: "door", friendly_name: "Front Door" } },
  "binary_sensor.hallway_motion": { state: "on", attributes: { device_class: "motion", friendly_name: "Hallway Motion" } },
  "climate.thermostat": { state: "heat", attributes: { hvac_modes: ["off", "heat", "cool", "auto"], min_temp: 7, max_temp: 35, current_temperature: 20.5, temperature: 21.5, hvac_action: "heating", friendly_name: "Thermostat", supported_features: 385 } },
  "cover.garage_door": { state: "closed", attributes: { current_position: 0, device_class: "garage", friendly_name: "Garage Door", supported_features: 15 } },
  "cover.office_blinds": { state: "open", attributes: { current_position: 60, device_class: "blind", friendly_name: "Office Blinds", supported_features: 15 } },
  "lock.front_door": { state: "locked", attributes: { friendly_name: "Front Door Lock", supported_features: 0 } },
  "person.matt": { state: "home", attributes: { editable: true, id: "matt", device_trackers: ["device_tracker.pixel"], friendly_name: "Matt" } },
  "person.alex": { state: "Work", attributes: { friendly_name: "Alex" } },
  "scene.movie_night": { state: iso(Date.now() - 86400e3), attributes: { entity_id: ["light.living_room"], friendly_name: "Movie Night" } },
  "script.good_night": { state: "off", attributes: { last_triggered: null, mode: "single", current: 0, friendly_name: "Good Night" } },
  "fan.bedroom_fan": { state: "off", attributes: { percentage: 0, percentage_step: 33.3, friendly_name: "Bedroom Fan" } },
  "input_boolean.guest_mode": { state: "off", attributes: { editable: true, friendly_name: "Guest Mode" } },
  "media_player.kitchen": { state: "unavailable", attributes: { friendly_name: "Kitchen Speaker" } },
  "sensor.very_long_name": { state: "3", attributes: { friendly_name: "Basement Dehumidifier Water Tank Fill Level (Ünit 2)", unit_of_measurement: "L" } },
};

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const doc = (id) => ({ entity_id: id, ...states[id], last_changed: iso(), last_updated: iso(), context: { id: "01J000", parent_id: null, user_id: null } });

function drift(id) {
  const s = states[id];
  if (!s || !/^sensor\./.test(id) || isNaN(parseFloat(s.state))) return;
  const v = parseFloat(s.state);
  const step = id.includes("power") ? (Math.random() - 0.5) * 120 : id.includes("temperature") ? (Math.random() - 0.5) * 0.4 : 0;
  if (step) s.state = (v + step).toFixed(2);
}

function set(id, state, attrs = {}) {
  states[id].state = state;
  Object.assign(states[id].attributes, attrs);
}

function service(domain, svc, id) {
  const s = states[id];
  if (!s) return json(400, { message: `Entity ${id} not found` });
  const on = s.state === "on";
  switch (`${domain}.${svc}`) {
    case "light.toggle": set(id, on ? "off" : "on", on ? { brightness: null } : { brightness: 178 }); break;
    case "switch.toggle": case "input_boolean.toggle": case "automation.toggle": set(id, on ? "off" : "on"); break;
    case "fan.toggle": set(id, on ? "off" : "on", { percentage: on ? 0 : 67 }); break;
    case "lock.lock": set(id, "locking"); setTimeout(() => set(id, "locked"), 1500); break;
    case "lock.unlock": set(id, "unlocking"); setTimeout(() => set(id, "unlocked"), 1500); break;
    case "cover.toggle": {
      const opening = s.state === "closed" || s.state === "closing";
      set(id, opening ? "opening" : "closing");
      setTimeout(() => set(id, opening ? "open" : "closed", { current_position: opening ? 100 : 0 }), 2500);
      break;
    }
    case "scene.turn_on": set(id, iso()); break;
    case "script.turn_on": set(id, "on"); setTimeout(() => set(id, "off"), 2000); break;
    case "media_player.media_play_pause": set(id, s.state === "playing" ? "paused" : "playing"); break;
    default: return json(400, { message: `Service ${domain}.${svc} not found.` });
  }
  console.error(`[mock-ha] ${domain}.${svc}(${id}) -> ${states[id].state}`);
  return json(200, [doc(id)]);
}

export default async function mock(url, { method, headers = {}, body }) {
  const u = new URL(url);
  if (u.hostname.includes("unreachable")) throw new Error("connect EHOSTUNREACH");
  if (u.hostname !== "ha.mock") return null;
  if (MODE === "dropout" && ++requests > 3) throw new Error("connect ETIMEDOUT");
  if (MODE === "slow") await new Promise((r) => setTimeout(r, 9000));
  if (MODE === "error500") return new Response("500 Internal Server Error", { status: 500 });
  const auth = headers.Authorization || headers.authorization;
  if (auth !== `Bearer ${TOKEN}`) return new Response("401: Unauthorized", { status: 401 });
  let m;
  if (method === "GET" && (m = /^\/api\/states\/(.+)$/.exec(u.pathname))) {
    const id = decodeURIComponent(m[1]);
    if (!states[id]) return json(404, { message: "Entity not found." });
    drift(id);
    return json(200, doc(id));
  }
  if (method === "POST" && (m = /^\/api\/services\/([a-z_]+)\/([a-z_]+)$/.exec(u.pathname))) {
    let entity;
    try { entity = JSON.parse(body || "{}").entity_id; } catch { return json(400, { message: "Invalid JSON" }); }
    return service(m[1], m[2], entity);
  }
  return json(404, { message: "Not found" });
}
