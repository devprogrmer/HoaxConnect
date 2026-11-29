const assert = require("node:assert/strict");
const test = require("node:test");
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");
const { createGameCatalogCache, validateManifest } = require("../game-catalog-cache.cjs");

const manifest = (version=1) => ({ version, generated_at: "2026-11-29T00:00:00.000Z", entries: [{
  slug:"pubg",kind:"game",name_en:"PUBG",name_fa:null,executables:["tslgame.exe"],route_profile:"competitive",artwork_url:null,
}] });
test("catalog cache validates, persists atomically and rejects downgrade", (t) => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"hc-catalog-")); t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const cache=createGameCatalogCache({userDataPath:root}); cache.save(manifest(2)); cache.save(manifest(1));
  assert.equal(cache.load().manifest.version,2);
});
test("catalog rejects duplicate slugs, unsafe executable names and insecure artwork", () => {
  assert.throws(()=>validateManifest({...manifest(),entries:[...manifest().entries,...manifest().entries]}));
  assert.throws(()=>validateManifest({...manifest(),entries:[{...manifest().entries[0],executables:["../bad.exe"]}]}));
  assert.throws(()=>validateManifest({...manifest(),entries:[{...manifest().entries[0],artwork_url:"http://bad.test/a.png"}]}));
});
