import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mixAudio } from "./audio.ts";
import { checkScript, checkTiming, checkVideo, merge, type Report } from "./check.ts";
import { run } from "./ffmpeg.ts";
import { buildMetadata } from "./metadata.ts";
import { openStage } from "./render.ts";
import { ROOT, episodeDir, listEpisodes, loadChannel, loadEpisode, plain } from "./schema.ts";
import { buildTimeline, toSrt } from "./timeline.ts";
import { SAMPLE_RATE, speak } from "./voice.ts";

const HELP = `使い方: npm run shorts -- <コマンド> <エピソード名>
  new      ひな形から新しいエピソードを作る
  check    台本の書き方と出典を確かめる(数秒)
  preview  全セリフの画面を 1 枚の画像に並べ、読みを表示する(動画は作らない)
  build    動画・表紙・字幕・投稿情報を書き出し、品質を測る`;

function print(report: Report) {
  for (const w of report.warnings) console.log(`注意  ${w}`);
  for (const e of report.errors) console.error(`エラー  ${e}`);
}

function checked(slug: string) {
  const episode = loadEpisode(slug);
  const others = listEpisodes().filter((s) => s !== slug).map((s) => ({ slug: s, number: loadEpisode(s).number }));
  const report = checkScript(episode, episodeDir(slug), others);
  if (report.errors.length) {
    print(report);
    throw new Error("台本を直してからやり直してください");
  }
  return { episode, report };
}

async function prepare(slug: string) {
  const { episode, report } = checked(slug);
  const channel = loadChannel();
  const clips = await speak(episode, channel);
  const timeline = buildTimeline(episode, clips.map((s) => s.map((c) => c.samples.length / SAMPLE_RATE)));
  const stage = await openStage(slug, episode, timeline);
  const out = join(ROOT, "output", slug);
  const work = join(out, "work");
  mkdirSync(work, { recursive: true });
  return { episode, channel, clips, timeline, stage, out, work, report: merge(report, checkTiming(timeline), { errors: stage.problems, warnings: [] }) };
}

async function preview(slug: string) {
  const { stage, clips, timeline, out, work, report } = await prepare(slug);
  try {
    const lines = timeline.scenes.flatMap((s) => s.lines);
    for (const [i, l] of lines.entries()) writeFileSync(join(work, `still${String(i).padStart(3, "0")}.jpg`), await stage.shot(l.end - 0.05));
    console.log("読み(違っていたら、その行に read を書く)");
    clips.flat().forEach((c, i) => console.log(`  ${plain(lines[i]!.text)}\n    ${c.kana.replaceAll("_", "")}`));
    const file = join(out, "preview.jpg");
    const columns = Math.min(5, lines.length);
    await run("ffmpeg", ["-y", "-i", join(work, "still%03d.jpg"), "-frames:v", "1", "-vf", `scale=432:-1,tile=${columns}x${Math.ceil(lines.length / columns)}:padding=12`, file]);
    print(report);
    console.log(`${timeline.duration.toFixed(1)} 秒  ${file}`);
    if (report.errors.length) process.exitCode = 1;
  } finally {
    await stage.close();
    rmSync(work, { recursive: true });
  }
}

async function build(slug: string) {
  const { episode, channel, clips, timeline, stage, out, work, report } = await prepare(slug);
  try {
    if (report.errors.length) {
      print(report);
      throw new Error("台本を直してからやり直してください");
    }
    const [silent, audio] = await Promise.all([stage.video(30, work), mixAudio(clips, timeline, channel, episode.number, work)]);
    const file = join(out, "video.mp4");
    await run("ffmpeg", ["-y", "-i", silent, "-i", audio, "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart", file]);
    writeFileSync(join(out, "cover.jpg"), await stage.shot(timeline.scenes[0]!.lines.at(-1)!.end - 0.05));
    writeFileSync(join(out, "captions.srt"), toSrt(timeline));
    const credits = [...new Set(clips.flat().map((c) => c.credit))];
    writeFileSync(join(out, "metadata.json"), JSON.stringify(buildMetadata(episode, channel, credits), null, 2));

    const { measured, ...video } = await checkVideo(file, timeline.duration);
    const total = merge(report, video);
    writeFileSync(join(out, "report.json"), JSON.stringify({ passed: total.errors.length === 0, ...total, measured }, null, 2));
    print(total);
    console.log(measured, `\n${file}`);
    if (total.errors.length) process.exitCode = 1;
  } finally {
    await stage.close();
    rmSync(work, { recursive: true });
  }
}

const [command, slug] = process.argv.slice(2);
try {
  if (!command || !slug || !["new", "check", "preview", "build"].includes(command)) throw new Error(HELP);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new Error("エピソード名は半角の英小文字・数字・ハイフンで付けてください");
  if (command === "new") {
    if (existsSync(episodeDir(slug))) throw new Error(`${slug} はすでにあります`);
    cpSync(join(ROOT, "episodes", "_template"), episodeDir(slug), { recursive: true });
    console.log(episodeDir(slug));
  } else if (command === "check") {
    print(checked(slug).report);
    console.log("台本に誤りはありません");
  } else if (command === "preview") await preview(slug);
  else await build(slug);
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
}
