import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, chromium, type Frame, type Page } from "playwright";
import { build, preview } from "vite";
import { assert, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import { bodyFrameScript } from "../../src/vite.ts";

const root = fileURLToPath(new URL("./page", import.meta.url));

let builtPage: string;
let browser: Browser;

beforeAll(async () => {
  builtPage = await mkdtemp(join(tmpdir(), "body-frame-"));
  await build({ root, logLevel: "error", plugins: [bodyFrameScript()], build: { outDir: builtPage } });
  browser = await chromium.launch();
  return async () => {
    await browser.close();
    await rm(builtPage, { recursive: true });
  };
});

interface OpenPage {
  readonly page: Page;
  readonly origin: string;
  readonly requestedPaths: readonly string[];
}

async function openPage(): Promise<OpenPage> {
  const server = await preview({
    root,
    logLevel: "error",
    build: { outDir: builtPage },
    preview: { host: "127.0.0.1", port: 0 },
  });
  onTestFinished(() => server.close());
  const [origin] = server.resolvedUrls?.local ?? [];
  assert.exists(origin);
  const requestedPaths: string[] = [];
  // why: the server answers a path that it has no file for with the page, and names the page as the path by then.
  server.httpServer.prependListener("request", ({ url }) => requestedPaths.push(url ?? ""));
  const context = await browser.newContext();
  onTestFinished(() => context.close());
  const page = await context.newPage();
  await page.goto(origin);
  return { page, origin, requestedPaths };
}

function findBodyFrame(page: Page): Frame {
  const [frame] = page.frames().filter((frame) => frame !== page.mainFrame());
  assert.exists(frame);
  return frame;
}

describe("a body frame", () => {
  it("lays out a Markdown body in a document of no origin, and is made as tall as that", async () => {
    const { page } = await openPage();
    await page.evaluate(() => globalThis.showMarkdown("## Identity\n\nA key signs for its holder.\n"));
    const frame = findBodyFrame(page);
    expect(await frame.evaluate(() => document.body.innerHTML)).toBe(
      "<h2>Identity</h2>\n<p>A key signs for its holder.</p>\n",
    );
    expect(await frame.evaluate(() => origin)).toBe("null");
    const bodyHeight = await frame.evaluate(() => document.documentElement.getBoundingClientRect().height);
    const frameHeight = await page.locator("iframe").evaluate((frame) => frame.getBoundingClientRect().height);
    expect(frameHeight).toBe(Math.ceil(bodyHeight));
  });

  it("shows HTML written in the text of a body as text", async () => {
    const { page } = await openPage();
    await page.evaluate(() => globalThis.showMarkdown("<script>document.title = 'run'</script>\n"));
    const frame = findBodyFrame(page);
    expect(await frame.evaluate(() => document.body.textContent)).toBe("<script>document.title = 'run'</script>\n");
    expect(await frame.evaluate(() => document.title)).toBe("");
  });

  it("sends no request for an image that a body names", async () => {
    const { page, origin, requestedPaths } = await openPage();
    const image = `${origin}chart.png`;
    await page.evaluate((image) => globalThis.showMarkdown(`![a chart](${image})\n`), image);
    expect(await findBodyFrame(page).evaluate(() => document.images[0]?.src)).toBe(image);
    expect(requestedPaths).not.toContain("/chart.png");
  });

  it("fails the showing of a body whose schema it has no reading for, with the reason", async () => {
    const { page } = await openPage();
    const outcome = await page.evaluate(() => globalThis.showPlainBody("plain").catch(String));
    expect(outcome).toMatch(/^Error: .+ is not a schema read here$/);
  });

  it("leaves nothing in the page once it is removed", async () => {
    const { page } = await openPage();
    const elementCounts = await page.evaluate(async () => {
      const before = document.body.childElementCount;
      await globalThis.showMarkdown("A key signs for its holder.\n");
      globalThis.removeBodyFrame();
      return { before, after: document.body.childElementCount };
    });
    expect(elementCounts.after).toBe(elementCounts.before);
  });
});
