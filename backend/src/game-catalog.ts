import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { authenticate } from "./auth.js";
import { pool } from "./db.js";

export const catalogEntrySchema = z.object({
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/),
  kind: z.enum(["game", "app"]), name_en: z.string().min(1).max(120),
  name_fa: z.string().min(1).max(120).nullable(),
  platforms: z.array(z.string().min(1).max(32)).min(1).max(8),
  launcher_ids: z.record(z.string(), z.string().max(120)),
  executables: z.array(z.string().regex(/^[^\\/:*?"<>|]{1,120}\.exe$/i)).min(1).max(16),
  regions: z.array(z.string().min(1).max(32)).max(32),
  tcp_ports: z.array(z.number().int().min(1).max(65535)).max(64),
  udp_ports: z.array(z.number().int().min(1).max(65535)).max(64),
  destination_cidrs: z.array(z.string().max(64)).max(128),
  route_profile: z.enum(["competitive", "resilient", "balanced"]),
  genre: z.string().min(1).max(60).default("other"),
  publisher: z.string().max(120).nullable().default(null),
  launchers: z.array(z.string().min(1).max(60)).max(16).default([]),
  editions: z.array(z.string().min(1).max(80)).max(32).default([]),
  popularity: z.number().int().min(0).max(1000000).default(0),
  artwork_url: z.string().url().max(500).nullable(), enabled: z.boolean(),
});

export async function readGameCatalog() {
  const [state, entries] = await Promise.all([
    pool.query<{ version: string; generated_at: Date }>("SELECT version::text, generated_at FROM game_catalog_state WHERE singleton=true"),
    pool.query(`SELECT slug,kind,name_en,name_fa,platforms,launcher_ids,executables,regions,
      tcp_ports,udp_ports,ARRAY(SELECT value::text FROM unnest(destination_cidrs) value) destination_cidrs,
      route_profile,genre,publisher,launchers,editions,popularity,artwork_url,enabled
      FROM game_catalog_entries WHERE enabled=true ORDER BY popularity DESC,kind,name_en`),
  ]);
  return { version: Number(state.rows[0]?.version ?? 1), generated_at: state.rows[0]?.generated_at.toISOString(), entries: entries.rows };
}

export async function registerGameCatalogRoutes(app: FastifyInstance) {
  app.post("/api/v1/catalog/games", async (request) => {
    await authenticate(request); z.object({}).strict().parse(request.body ?? {});
    return { data: await readGameCatalog() };
  });
}
