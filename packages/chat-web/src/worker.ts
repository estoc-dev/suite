import { serveInWorker } from "@estoc/app/worker";
import { chatApp } from "@estoc/chat/app";

serveInWorker(chatApp, {
  directory: { fileSystem: "opfs-sahpool", path: "/chat" },
  blobsName: "blobs",
  keptOutcomesName: "kept-outcomes",
});
