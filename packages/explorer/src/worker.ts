import { serveInWorker } from "@estoc/app/worker";
import { explorerApp } from "./app.ts";

serveInWorker(explorerApp, {
  directory: "/store",
  blobsName: "blobs",
  keptOutcomesName: "kept-outcomes",
});
