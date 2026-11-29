"use strict";
const fs = require("node:fs");
const path = require("node:path");

const MAX_BYTES = 20 * 1024 * 1024;
const MAX_ENTRIES = 20000;
const SLUG = /^[a-z0-9][a-z0-9-]{1,63}$/;
const EXE = /^[^\\/:*?"<>|]{1,120}\.exe$/i;

function validateManifest(value) {
  if (!value || typeof value !== "object" || !Number.isSafeInteger(value.version) || value.version < 1 ||
      !Number.isFinite(Date.parse(value.generated_at)) || !Array.isArray(value.entries) || value.entries.length > MAX_ENTRIES)
    throw new Error("Invalid game catalog manifest.");
  const slugs = new Set();
  for (const item of value.entries) {
    if (!item || !SLUG.test(item.slug || "") || slugs.has(item.slug) || !["game","app"].includes(item.kind) ||
        typeof item.name_en !== "string" || item.name_en.length < 1 || item.name_en.length > 120 ||
        !Array.isArray(item.executables) || item.executables.length < 1 || item.executables.length > 16 ||
        item.executables.some((name) => !EXE.test(name)) ||
        !["competitive","resilient","balanced"].includes(item.route_profile))
      throw new Error("Invalid game catalog entry.");
    if (item.artwork_url && (!/^https:\/\//.test(item.artwork_url) || item.artwork_url.length > 500))
      throw new Error("Invalid game catalog artwork URL.");
    slugs.add(item.slug);
  }
  return JSON.parse(JSON.stringify(value));
}

function createGameCatalogCache({ userDataPath, clock = () => Date.now() }) {
  const directory = path.join(userDataPath, "catalog");
  const filename = path.join(directory, "game-catalog-v1.json");
  function load() {
    try {
      const stat = fs.statSync(filename); if (stat.size > MAX_BYTES) return null;
      return { manifest: validateManifest(JSON.parse(fs.readFileSync(filename, "utf8"))), stale: clock() - stat.mtimeMs > 86_400_000 };
    } catch { return null; }
  }
  function save(manifest) {
    const valid = validateManifest(manifest); const encoded = JSON.stringify(valid);
    if (Buffer.byteLength(encoded) > MAX_BYTES) throw new Error("Game catalog exceeds cache limit.");
    const current = load(); if (current && current.manifest.version > valid.version) return current.manifest;
    fs.mkdirSync(directory, { recursive: true }); const temporary = `${filename}.tmp`;
    fs.writeFileSync(temporary, encoded, { mode: 0o600 }); fs.renameSync(temporary, filename);
    return valid;
  }
  return Object.freeze({ load, save });
}
module.exports = { MAX_BYTES, validateManifest, createGameCatalogCache };
