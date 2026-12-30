// How each kind of entity looks and what OK / Start do with it.

import type { Entity } from "./ha.ts";

export interface Action {
  domain: string;
  service: string;
  /** Shown in the toast while the call runs, e.g. "Turning off". */
  label: string;
  /** State to show (dimmed) until Home Assistant confirms. */
  predict?: string;
  /** Ask for a second OK first (unlocking, garage doors). */
  confirm?: string;
  /** Scenes, scripts, buttons: Start triggers these too. */
  run?: boolean;
}

export interface View {
  icon: string;
  /** "#RRGGBB" for the icon and value. */
  color: string;
  /** Icon colour when it differs from the value colour (thermostat: mode vs temperature). */
  iconColor?: string;
  value: string;
  unit: string;
  /** Draw a degree glyph between value and unit. */
  degree: boolean;
  /** Small text at the right of the value line (target temperature, brightness...). */
  extra: string;
  extraColor: string;
  action: Action | null;
}

const ON = "#FFD60A", GREEN = "#30D158", RED = "#FF453A", AMBER = "#FF9F0A", BLUE = "#0A84FF", CYAN = "#64D2FF", WHITE = "#FFFFFF", OFF = "#6E6E73", PURPLE = "#BF5AF2";

const TOGGLE = ["light", "switch", "fan", "input_boolean", "automation", "siren", "humidifier"];

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const words = (s: string) => cap(s.replace(/_/g, " "));

/** "21.456" -> "21.5", "1534.2" -> "1534", "0.0412" -> "0.04"; non-numbers unchanged. */
export function fmtNum(s: string): string {
  if (!/^-?\d+(\.\d+)?$/.test(s)) return s;
  const n = parseFloat(s);
  const a = Math.abs(n);
  const d = a >= 100 ? 0 : a >= 1 ? 1 : 2;
  let out = n.toFixed(d);
  if (out.indexOf(".") >= 0) out = out.replace(/0+$/, "").replace(/\.$/, "");
  if (out.length > 6 && a >= 10000) out = (n / 1000).toFixed(a >= 100000 ? 0 : 1) + "k";
  return out;
}

function tempColor(t: number): string {
  if (t <= 0) return BLUE;
  if (t < 15) return CYAN;
  if (t < 23) return GREEN;
  if (t < 28) return AMBER;
  return RED;
}

function hhmm(iso: string | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const p = (n: number) => (n < 10 ? "0" : "") + n;
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function present(e: Entity): View {
  const s = e.state;
  const v: View = { icon: "question", color: WHITE, value: words(s) || "-", unit: "", degree: false, extra: "", extraColor: OFF, action: null };
  if (s === "unavailable" || s === "unknown") {
    v.value = s === "unknown" ? "Unknown" : "Unavailable";
    v.color = OFF;
  }
  const dead = v.color === OFF && (s === "unavailable" || s === "unknown");
  const on = s === "on";

  if (TOGGLE.indexOf(e.domain) >= 0) {
    v.action = { domain: e.domain, service: "toggle", label: on ? "Turning off" : "Turning on", predict: on ? "off" : "on" };
    if (!dead) { v.value = on ? "On" : s === "off" ? "Off" : words(s); v.color = on ? GREEN : OFF; }
    switch (e.domain) {
      case "light":
        v.icon = "bulb";
        if (on) v.color = ON;
        if (on && e.num.brightness !== undefined) { v.extra = `${Math.round((e.num.brightness / 255) * 100)}%`; v.extraColor = ON; }
        break;
      case "fan":
        v.icon = "fan";
        if (on && e.num.percentage !== undefined) { v.extra = `${Math.round(e.num.percentage)}%`; v.extraColor = GREEN; }
        break;
      case "automation":
        v.icon = "play";
        break;
      case "input_boolean":
      case "switch":
        v.icon = e.deviceClass === "outlet" ? "power" : on ? "toggleOn" : "toggleOff";
        break;
      default:
        v.icon = "power";
    }
    return v;
  }

  switch (e.domain) {
    case "sensor": {
      const dc = e.deviceClass;
      const n = parseFloat(s);
      const numeric = !dead && /^-?\d+(\.\d+)?$/.test(s);
      if (numeric) { v.value = fmtNum(s); v.unit = e.unit; }
      if (dc === "temperature" || /^.?[CF]$/.test(e.unit) && /temp/i.test(e.id)) {
        v.icon = "thermo"; v.degree = /^[CF]$/.test(e.unit);
        if (numeric) v.color = tempColor(e.unit === "F" ? ((n - 32) * 5) / 9 : n);
      } else if (dc === "humidity" || dc === "moisture") { v.icon = "drop"; if (numeric) v.color = CYAN; }
      else if (dc === "power" || dc === "energy" || dc === "current" || dc === "voltage") { v.icon = "bolt"; if (numeric) v.color = ON; }
      else if (dc === "battery") { v.icon = "battery"; if (numeric) v.color = n < 15 ? RED : n < 35 ? AMBER : GREEN; }
      else if (dc === "illuminance") { v.icon = "sun"; if (numeric) v.color = ON; }
      else { v.icon = "gauge"; if (numeric) v.color = WHITE; }
      if (!numeric && !dead) v.value = words(s);
      return v;
    }
    case "binary_sensor": {
      const dc = e.deviceClass;
      if (dead) { v.icon = "question"; return v; }
      if (dc === "door" || dc === "window" || dc === "opening" || dc === "garage_door") {
        v.icon = on ? "doorOpen" : "doorClosed"; v.value = on ? "Open" : "Closed"; v.color = on ? AMBER : GREEN;
      } else if (dc === "motion" || dc === "occupancy" || dc === "presence") {
        v.icon = "motion"; v.value = on ? "Detected" : "Clear"; v.color = on ? AMBER : OFF;
      } else if (dc === "moisture") {
        v.icon = "drop"; v.value = on ? "Wet" : "Dry"; v.color = on ? RED : GREEN;
      } else if (dc === "smoke" || dc === "gas" || dc === "carbon_monoxide" || dc === "problem" || dc === "safety") {
        v.icon = "flame"; v.value = on ? (dc === "problem" ? "Problem" : "Alarm!") : "OK"; v.color = on ? RED : GREEN;
      } else if (dc === "connectivity") {
        v.icon = "power"; v.value = on ? "Connected" : "Offline"; v.color = on ? GREEN : RED;
      } else {
        v.icon = on ? "toggleOn" : "toggleOff"; v.value = on ? "On" : "Off"; v.color = on ? GREEN : OFF;
      }
      return v;
    }
    case "climate": {
      const cur = e.num.current_temperature, target = e.num.temperature;
      const unit = e.unit || "C";
      v.icon = s === "cool" ? "snow" : s === "off" ? "thermo" : "flame";
      v.color = s === "off" ? OFF : s === "cool" ? BLUE : AMBER;
      v.iconColor = v.color;
      if (cur !== undefined) { v.value = fmtNum(String(cur)); v.degree = true; v.unit = unit === "F" ? "F" : "C"; v.color = s === "off" ? WHITE : tempColor(cur); }
      if (s === "off") { v.extra = "off"; v.extraColor = OFF; }
      else if (target !== undefined) { v.extra = `>${fmtNum(String(target))}`; v.extraColor = s === "cool" ? BLUE : AMBER; }
      else if (e.num.target_temp_low !== undefined && e.num.target_temp_high !== undefined) { v.extra = `${fmtNum(String(e.num.target_temp_low))}-${fmtNum(String(e.num.target_temp_high))}`; v.extraColor = GREEN; }
      if (dead) { v.value = "Unavailable"; v.color = OFF; v.unit = ""; v.degree = false; v.extra = ""; }
      return v;
    }
    case "cover": {
      const garage = e.deviceClass === "garage" || e.deviceClass === "gate" || e.deviceClass === "door";
      const open = s === "open" || s === "opening";
      v.icon = garage ? (open ? "garageOpen" : "garage") : "blind";
      if (!dead) {
        v.value = words(s); v.color = s === "closed" ? GREEN : s === "open" ? AMBER : CYAN;
        if (e.num.current_position !== undefined && s === "open") { v.extra = `${Math.round(e.num.current_position)}%`; v.extraColor = AMBER; }
        v.action = { domain: "cover", service: "toggle", label: open ? "Closing" : "Opening", predict: open ? "closing" : "opening" };
        if (garage) v.action.confirm = open ? "OK again to close" : "OK again to open";
      }
      return v;
    }
    case "lock": {
      const locked = s === "locked";
      v.icon = locked || s === "locking" ? "lockClosed" : "lockOpen";
      if (!dead) {
        v.value = words(s); v.color = locked ? GREEN : s === "jammed" ? RED : s === "unlocked" || s === "open" ? RED : AMBER;
        v.action = locked
          ? { domain: "lock", service: "unlock", label: "Unlocking", predict: "unlocking", confirm: "OK again to unlock" }
          : { domain: "lock", service: "lock", label: "Locking", predict: "locking" };
      }
      return v;
    }
    case "person":
    case "device_tracker":
      v.icon = "person";
      if (!dead) { v.value = s === "home" ? "Home" : s === "not_home" ? "Away" : words(s); v.color = s === "home" ? GREEN : s === "not_home" ? OFF : CYAN; }
      return v;
    case "scene":
      v.icon = "star"; v.value = "Activate"; v.color = PURPLE;
      v.action = { domain: "scene", service: "turn_on", label: "Activating", run: true };
      return v;
    case "script":
      v.icon = "play"; v.value = on ? "Running" : "Run"; v.color = on ? GREEN : PURPLE;
      v.action = { domain: "script", service: "turn_on", label: "Starting", predict: "on", run: true };
      return v;
    case "button":
    case "input_button":
      v.icon = "power"; v.value = "Press"; v.color = PURPLE;
      v.action = { domain: e.domain, service: "press", label: "Pressing", run: true };
      return v;
    case "media_player": {
      v.icon = "note";
      const playing = s === "playing";
      if (!dead) {
        v.color = playing ? GREEN : s === "paused" ? AMBER : OFF;
        v.value = playing && e.str.media_title ? e.str.media_title : words(s);
        if (playing || s === "paused") v.action = { domain: "media_player", service: "media_play_pause", label: playing ? "Pausing" : "Playing", predict: playing ? "paused" : "playing" };
      }
      return v;
    }
    case "sun": {
      const up = s === "above_horizon";
      v.icon = up ? "sun" : "moon"; v.color = up ? ON : CYAN; v.value = up ? "Up" : "Down";
      const next = hhmm(up ? e.str.next_setting : e.str.next_rising);
      if (next) { v.extra = `${up ? "sets" : "rises"} ${next}`; v.extraColor = up ? AMBER : CYAN; }
      return v;
    }
    case "input_number":
    case "number":
    case "counter":
      v.icon = "gauge"; v.value = fmtNum(s); v.unit = e.unit; v.color = WHITE;
      return v;
    case "weather":
      v.icon = s === "sunny" || s === "clear-night" ? (s === "sunny" ? "sun" : "moon") : "drop";
      v.value = words(s.replace(/-/g, " ")); v.color = CYAN;
      return v;
    case "alarm_control_panel": {
      const armed = s.indexOf("armed") === 0;
      v.icon = armed ? "lockClosed" : "lockOpen"; v.value = words(s); v.color = s === "triggered" ? RED : armed ? GREEN : AMBER;
      return v;
    }
    default:
      v.icon = "home";
      if (!dead) { v.value = fmtNum(s) === s ? words(s) : fmtNum(s); v.unit = e.unit; v.color = WHITE; }
      return v;
  }
}
