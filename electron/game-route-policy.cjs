"use strict";

const path = require("node:path");

const PROFILES = Object.freeze({
  competitive: Object.freeze({ id: "competitive", pathCount: 3, label: "Competitive gaming" }),
  resilient: Object.freeze({ id: "resilient", pathCount: 3, label: "Resilient online gaming" }),
  balanced: Object.freeze({ id: "balanced", pathCount: 2, label: "Balanced applications" }),
});

const COMPETITIVE = new Set([
  "cs2.exe", "valorant-win64-shipping.exe", "tslgame.exe", "cod.exe",
  "r5apex.exe", "r5apex_dx12.exe", "fortniteclient-win64-shipping.exe",
  "rainbowsix.exe", "rainbowsix_dx11.exe", "rainbowsix_vulkan.exe",
]);
const RESILIENT = new Set([
  "dota2.exe", "league of legends.exe", "rocketleague.exe", "overwatch.exe",
  "destiny2.exe", "wow.exe", "wowclassic.exe", "fivem.exe", "gta5.exe",
]);

function executableName(value) {
  if (typeof value !== "string" || !path.win32.isAbsolute(value)) return "";
  return path.win32.basename(value).toLowerCase();
}

function resolveGameRoutePolicy(apps, requestedPathCount = "auto") {
  if (!Array.isArray(apps) || apps.length === 0) throw new Error("Selected applications are required.");
  const names = apps.map((app) => executableName(app?.path)).filter(Boolean);
  const detected = names.some((name) => COMPETITIVE.has(name))
    ? PROFILES.competitive
    : names.some((name) => RESILIENT.has(name)) ? PROFILES.resilient : PROFILES.balanced;
  if (requestedPathCount !== "auto") {
    if (!Number.isInteger(requestedPathCount) || requestedPathCount < 2 || requestedPathCount > 5)
      throw new Error("Path count must be auto or between two and five.");
    return Object.freeze({ ...detected, id: `${detected.id}-manual`, pathCount: requestedPathCount, automatic: false });
  }
  return Object.freeze({ ...detected, automatic: true });
}

module.exports = { PROFILES, resolveGameRoutePolicy };
