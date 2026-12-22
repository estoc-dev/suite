import { serveInWorker } from "@estoc/app/worker";
import { explorerApp } from "./app.ts";
import { explorerFiles } from "./explorer-files.ts";

serveInWorker(explorerApp, explorerFiles);
