import { existsSync } from "node:fs";
import { extname, join } from "node:path";
import { TARGET_LUFS, measure } from "./audio.ts";
import { run } from "./ffmpeg.ts";
import { plain, type Episode } from "./schema.ts";
import type { Timeline } from "./timeline.ts";

export type Report = { errors: string[]; warnings: string[] };

/** 台本だけで分かる問題を調べる */
export function checkScript(episode: Episode, dir: string, others: { slug: string; number: number }[] = []): Report {
  const errors: string[] = [];
  const warnings: string[] = [];
  const known = new Set(episode.sources.map((s) => s.id));
  const used = new Set(episode.scenes.flatMap((s) => s.sources));

  for (const o of others) if (o.number === episode.number) errors.push(`番号 ${episode.number} は ${o.slug} で使われています`);
  for (const id of known) if (!used.has(id)) warnings.push(`出典 ${id} はどの場面からも参照されていません`);

  episode.scenes.forEach((scene, i) => {
    const at = `場面 ${i + 1}`;
    for (const id of scene.sources) if (!known.has(id)) errors.push(`${at}: 出典 ${id} が sources にありません`);
    const claims = [scene.heading, ...scene.lines.map((l) => l.text)].some((t) => /[0-9０-９]/.test(t)) || scene.visual.type === "compare";
    if (claims && scene.sources.length === 0) errors.push(`${at}: 数字を出すのに出典がありません`);
    for (const line of scene.lines) {
      if ((line.text.split("*").length - 1) % 2) errors.push(`${at}: 強調記号 * が閉じていません「${line.text}」`);
    }
    if ("file" in scene.visual) {
      const { type, file } = scene.visual;
      const allowed = type === "illustration" ? [".svg"] : [".jpg", ".jpeg", ".png", ".webp"];
      if (!allowed.includes(extname(file).toLowerCase())) errors.push(`${at}: ${type} に使えるのは ${allowed.join(" ")} です(${file})`);
      else if (!existsSync(join(dir, file))) errors.push(`${at}: 素材がありません(${file})`);
    }
  });

  const hook = plain(episode.scenes[0]!.lines[0]!.text);
  if (hook.length > 24) warnings.push(`最初のひと言が長めです(${hook.length} 文字)`);
  return { errors, warnings };
}

export function checkTiming(timeline: Timeline): Report {
  const { duration, scenes } = timeline;
  const errors = duration > 180 ? [`長さが ${duration.toFixed(1)} 秒です。Shorts の上限は 180 秒です`] : [];
  const warnings: string[] = [];
  if (duration <= 180 && duration > 60) warnings.push(`長さが ${duration.toFixed(1)} 秒です。60 秒を超えると、著作権の申し立てが付いた時点で再生できなくなります`);
  if (duration < 15) warnings.push(`長さが ${duration.toFixed(1)} 秒と短めです`);
  scenes.forEach((s, i) => {
    if (s.end - s.start > 12) warnings.push(`場面 ${i + 1} が ${(s.end - s.start).toFixed(1)} 秒続きます。絵を分けると飽きられにくくなります`);
  });
  return { errors, warnings };
}

/** 書き出した動画そのものを測る */
export async function checkVideo(file: string, expected: number) {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,codec_name,width,height,pix_fmt,duration", "-of", "json", file]);
  const streams = JSON.parse(stdout).streams as Record<string, string | number>[];
  const video = streams.find((s) => s.codec_type === "video");
  const audio = streams.find((s) => s.codec_type === "audio");
  if (!video || !audio) return { errors: ["映像か音声が入っていません"], warnings: [], measured: {} };

  const loud = await measure(file);
  const measured = {
    size: `${video.width}x${video.height}`, video: `${video.codec_name} ${video.pix_fmt}`, audio: String(audio.codec_name),
    seconds: Number(video.duration), lufs: Number(loud.input_i), truePeak: Number(loud.input_tp),
  };
  const errors: string[] = [];
  const warnings: string[] = [];
  if (measured.size !== "1080x1920") errors.push(`大きさが ${measured.size} です`);
  for (const [name, s] of [["映像", video], ["音声", audio]] as const) {
    if (Math.abs(Number(s.duration) - expected) > 0.15) errors.push(`${name}の長さ ${s.duration} 秒が予定の ${expected.toFixed(2)} 秒と合いません`);
  }
  // 無音だと -inf になるので、範囲内であることを確かめる形にする
  if (!(Math.abs(measured.lufs - TARGET_LUFS) <= 3)) errors.push(`音量が ${loud.input_i} LUFS です(基準 ${TARGET_LUFS})`);
  else if (Math.abs(measured.lufs - TARGET_LUFS) > 1) warnings.push(`音量が ${loud.input_i} LUFS です(基準 ${TARGET_LUFS})`);
  if (measured.truePeak > -0.5) warnings.push(`ピークが ${loud.input_tp} dBTP で、音割れのおそれがあります`);
  return { errors, warnings, measured };
}

export const merge = (...reports: Report[]): Report => ({
  errors: reports.flatMap((r) => r.errors), warnings: reports.flatMap((r) => r.warnings),
});
