import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { openDatabase } from "@42tris/db";
import { createEmbeddedTetraim } from "@42tris/tetraim/server";
import { createApp } from "./app";

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be between 1 and 65535");
// Default: <repo>/data/42tris.db, which git and Docker ignore. An empty DATABASE_PATH counts as unset.
const databasePath = process.env.DATABASE_PATH || resolve(import.meta.dir, "../../../data/42tris.db");
mkdirSync(dirname(databasePath), { recursive: true });
// Opened and migrated before listening: a bad path or a failed migration stops the server at startup.
const db = openDatabase(databasePath);
// Tetraim (the 1v1 arena shooter) runs on Colyseus, mounted under /colyseus.
const tetraim = await createEmbeddedTetraim();
const app = createApp({ db, production: process.env.NODE_ENV === "production", origins: process.env.ALLOWED_ORIGINS?.split(",").map(s => s.trim()).filter(Boolean), tetraim: tetraim.transport })
  .listen({ port, hostname: process.env.HOST ?? "127.0.0.1" });
console.log(`42tris server listening on ${app.server!.url}`);
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, async () => { await Promise.all([app.stop(), tetraim.stop()]); db.$client.close(); process.exit(0); });
