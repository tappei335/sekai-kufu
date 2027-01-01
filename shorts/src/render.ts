import { once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser } from "playwright";
import { encoder, run } from "./ffmpeg.ts";
import { ROOT, episodeDir, type Episode } from "./schema.ts";
import type { Timeline } from "./timeline.ts";

const SIZE = { width: 1080, height: 1920 };
const MIME: Record<string, string> = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

function stageData(slug: string, episode: Episode, timeline: Timeline) {
  const scenes = episode.scenes.map((scene, i) => {
    const v = scene.visual;
    const file = "file" in v ? join(episodeDir(slug), v.file) : "";
    const visual =
      v.type === "illustration" ? { type: v.type, svg: readFileSync(file, "utf8") }
      : v.type === "photo" ? { type: v.type, credit: v.credit, src: `data:${MIME[extname(file).toLowerCase()]};base64,${readFileSync(file, "base64")}` }
      : v;
    return { ...timeline.scenes[i]!, heading: scene.heading, headingColor: scene.headingColor, visual };
  });
  return { number: episode.number, subject: episode.subject, scenes };
}

export type Stage = Awaited<ReturnType<typeof openStage>>;

export async function openStage(slug: string, episode: Episode, timeline: Timeline) {
  const data = stageData(slug, episode, timeline);
  const browsers: Browser[] = [];

  const openPage = async () => {
    const browser = await chromium.launch();
    browsers.push(browser);
    const page = await browser.newPage({ viewport: SIZE });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(pathToFileURL(join(ROOT, "src/web/stage.html")).href);
    const problems = (await page.evaluate((d) => (window as any).setup(d), data)) as string[];
    if (errors.length) throw new Error(`画面の組み立てに失敗しました: ${errors.join(" / ")}`);
    const shot = async (t: number) => {
      await page.evaluate((s) => (window as any).seek(s), t);
      return page.screenshot({ type: "jpeg", quality: 95, animations: "allow", caret: "initial" });
    };
    return { shot, problems };
  };

  const first = await openPage();
  return {
    problems: first.problems,
    shot: first.shot,
    close: () => Promise.all(browsers.map((b) => b.close())),

    /** 全フレームを分担して描き、1 本の無音動画にする */
    async video(fps: number, work: string): Promise<string> {
      const frames = Math.round(timeline.duration * fps);
      const workers = Math.max(1, Math.min(6, availableParallelism()));
      const pages = [first, ...(await Promise.all(Array.from({ length: workers - 1 }, openPage)))];
      const parts = await Promise.all(pages.map(async ({ shot }, w) => {
        const file = join(work, `part${w}.mp4`);
        const { child, done } = encoder(file, fps);
        for (let f = Math.floor((frames * w) / workers); f < Math.floor((frames * (w + 1)) / workers); f++) {
          if (child.exitCode !== null) break;
          if (!child.stdin!.write(await shot(f / fps))) await Promise.race([once(child.stdin!, "drain"), done]);
        }
        child.stdin!.end();
        await done;
        return file;
      }));
      const list = join(work, "parts.txt");
      writeFileSync(list, parts.map((p) => `file '${p.replaceAll("'", "'\\''")}'\n`).join(""));
      const out = join(work, "silent.mp4");
      await run("ffmpeg", ["-y", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", out]);
      return out;
    },
  };
}
