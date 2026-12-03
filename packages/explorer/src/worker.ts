import { serveInWorker } from "@estoc/app/worker";
import { explorerApp } from "./app.ts";

serveInWorker(explorerApp, {
  fileSystem: "opfs-sahpool",
  directory: "/store",
  blobsName: "blobs",
  keptOutcomesName: "kept-outcomes",
});
