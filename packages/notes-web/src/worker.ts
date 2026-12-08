import { serveInWorker } from "@estoc/app/worker";
import { notesApp } from "@estoc/notes/app";

serveInWorker(notesApp, {
  directory: { fileSystem: "opfs-sahpool", path: "/notes" },
  blobsName: "blobs",
  keptOutcomesName: "kept-outcomes",
});
