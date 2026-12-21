import path from "node:path";
import { NetlifyDev } from "@netlify/dev";

const projectRoot = process.cwd();
const migrationsDir = path.join(projectRoot, "netlify", "database", "migrations");

const nd = new NetlifyDev({
  projectRoot,
  database: { enabled: true },
  functions: { enabled: false },
  edgeFunctions: { enabled: false },
  blobs: { enabled: false },
  images: { enabled: false },
  redirects: { enabled: false },
  headers: { enabled: false },
  staticFiles: { enabled: false },
});

try {
  await nd.start();
  if (!nd.db) {
    throw new Error("Local Netlify Database failed to start.");
  }
  const applied = await nd.db.applyMigrations(migrationsDir);
  if (applied.length === 0) {
    console.log("Local DB is already up to date.");
  } else {
    console.log("Applied local migrations:", applied.join(", "));
  }
} finally {
  await nd.stop();
}
process.exit(0);
