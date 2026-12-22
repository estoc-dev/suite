import { serveInWorker } from "@estoc/app/worker";
import { notesApp } from "@estoc/notes/app";
import { notesFiles } from "./notes-files.ts";

serveInWorker(notesApp, notesFiles);
