import "./setup.js";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { catalogEntrySchema } from "../src/game-catalog.js";

test("catalog migration has versioning and bounded routing metadata", async () => {
  const sql = await readFile(new URL("../migrations/016_game_catalog.sql", import.meta.url), "utf8");
  for (const marker of ["game_catalog_state","game_catalog_entries","destination_cidrs","route_profile","cardinality(executables)"])
    assert.ok(sql.includes(marker), `migration is missing ${marker}`);
});

test("catalog contract rejects invalid executables and port ranges", () => {
  const base = { slug:"pubg",kind:"game",name_en:"PUBG",name_fa:null,platforms:["windows"],launcher_ids:{steam:"578080"},
    executables:["tslgame.exe"],regions:["eu"],tcp_ports:[443],udp_ports:[3074],destination_cidrs:[],
    route_profile:"competitive",artwork_url:null,enabled:true };
  assert.equal(catalogEntrySchema.parse(base).slug,"pubg");
  assert.throws(()=>catalogEntrySchema.parse({...base,executables:["../bad.exe"]}));
  assert.throws(()=>catalogEntrySchema.parse({...base,udp_ports:[70000]}));
});
