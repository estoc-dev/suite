import { serveInWorker } from "@estoc/app/worker";
import { chatApp } from "@estoc/chat/app";

serveInWorker(chatApp, {
  fileSystem: "opfs-sahpool",
  directory: "/chat",
  blobsName: "blobs",
  keptOutcomesName: "kept-outcomes",
});
