import { plain, type Episode } from "./schema.ts";

export type TimedLine = { text: string; start: number; end: number };
export type TimedScene = { start: number; end: number; lines: TimedLine[] };
export type Timeline = { duration: number; scenes: TimedScene[] };

const LEAD = 0.1; // 冒頭の間。長いと離脱につながるので最小限
const LINE_GAP = 0.08;
const SCENE_GAP = 0.3;
const TAIL = 0.9;

/** 音声の長さ(秒)から、場面と字幕の時刻を決める */
export function buildTimeline(episode: Episode, seconds: number[][]): Timeline {
  let t = LEAD;
  const scenes = episode.scenes.map((scene, i): TimedScene => {
    const start = i === 0 ? 0 : t - SCENE_GAP / 2;
    const lines = scene.lines.map((line, j): TimedLine => {
      const length = seconds[i]?.[j];
      if (length === undefined) throw new Error(`場面 ${i + 1} の ${j + 1} 行目の音声がありません`);
      const timed = { text: line.text, start: t, end: t + length };
      t += length + LINE_GAP;
      return timed;
    });
    t += SCENE_GAP - LINE_GAP;
    return { start, end: t - SCENE_GAP / 2, lines };
  });
  const last = scenes.at(-1)!;
  const duration = last.lines.at(-1)!.end + TAIL;
  last.end = duration;
  return { duration, scenes };
}

export function toSrt(timeline: Timeline): string {
  const stamp = (s: number) => {
    const ms = Math.round(s * 1000);
    const p = (n: number, w = 2) => String(n).padStart(w, "0");
    return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
  };
  return timeline.scenes
    .flatMap((s) => s.lines)
    .map((l, i) => `${i + 1}\n${stamp(l.start)} --> ${stamp(l.end)}\n${plain(l.text)}\n`)
    .join("\n");
}
