import { serveInWorker } from "@estoc/app/worker";
import { notesApp } from "@estoc/notes/app";

serveInWorker(notesApp, { blobsPath: "/notes/blobs", keptOutcomesPath: "/notes/kept-outcomes" });
