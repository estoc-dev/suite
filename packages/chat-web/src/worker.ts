import { serveInWorker } from "@estoc/app/worker";
import { chatApp } from "@estoc/chat/app";
import { chatFiles } from "./chat-files.ts";

serveInWorker(chatApp, chatFiles);
