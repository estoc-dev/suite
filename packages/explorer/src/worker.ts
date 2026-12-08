import { serveInWorker } from "@estoc/app/worker";
import { explorerApp } from "./app.ts";

serveInWorker(explorerApp, {
  directory: { fileSystem: "opfs-sahpool", path: "/store" },
  blobsName: "blobs",
  keptOutcomesName: "kept-outcomes",
});
