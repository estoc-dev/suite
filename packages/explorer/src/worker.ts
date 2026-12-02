import { serveInWorker } from "@estoc/app/worker";
import { explorerApp } from "./app.ts";

serveInWorker(explorerApp, { blobsPath: "/store/blobs", keptOutcomesPath: "/store/kept-outcomes" });
