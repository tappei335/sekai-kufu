import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { run } from "./ffmpeg.ts";
import { ROOT, type Channel } from "./schema.ts";
import type { Timeline } from "./timeline.ts";
import { SAMPLE_RATE, encodeWav, type Clip } from "./voice.ts";

export const TARGET_LUFS = -14; // YouTube の再生音量の基準に合わせる

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** 木琴風の短い伴奏を作る。seed ごとに調とフレーズが変わり、権利処理のいらない音源になる */
export function composeBgm(duration: number, seed: number, accents: number[]): Int16Array {
  const total = Math.ceil(duration * SAMPLE_RATE);
  const mix = [new Float32Array(total), new Float32Array(total)] as const;
  let state = (seed * 2654435761) >>> 0 || 1;
  const random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32);

  const note = (at: number, midi: number, gain: number, decay: number, pan: number) => {
    const from = Math.floor(at * SAMPLE_RATE);
    const length = Math.min(total - from, Math.floor(decay * 5 * SAMPLE_RATE));
    const w = 2 * Math.PI * hz(midi);
    for (let i = 0; i < length; i++) {
      const s = i / SAMPLE_RATE;
      const attack = Math.min(1, s / 0.004);
      const v = gain * attack * (Math.sin(w * s) * Math.exp(-s / decay) + 0.28 * Math.sin(3.93 * w * s) * Math.exp((-s * 5) / decay));
      mix[0][from + i]! += v * (1 - pan);
      mix[1][from + i]! += v * pan;
    }
  };

  const key = 60 + Math.floor(random() * 6) - 2;
  const chords = [[0, 4, 7], [-3, 0, 4], [5, 9, 12], [7, 11, 14]];
  const beat = 60 / (100 + Math.floor(random() * 12));
  const rhythm = Array.from({ length: 8 }, (_, i) => i % 4 === 0 || random() < 0.6);
  const shape = rhythm.map(() => Math.floor(random() * 3));
  for (let step = 0; (step * beat) / 2 < duration; step++) {
    const at = (step * beat) / 2;
    const chord = chords[Math.floor(step / 8) % 4]!;
    if (step % 8 === 0) note(at, key + chord[0]! - 12, 0.3, 0.7, 0.5);
    if (step % 8 === 4) note(at, key + chord[2]! - 12, 0.18, 0.5, 0.5);
    if (rhythm[step % 8]) note(at, key + chord[shape[step % 8]!]! + 12, 0.15, 0.22, step % 2 ? 0.32 : 0.68);
  }
  // 場面が変わる瞬間に短い上行音を添える
  for (const at of accents) [12, 19, 24].forEach((n, i) => note(at + i * 0.055, key + n, 0.3, 0.16, 0.5));

  const out = new Int16Array(total * 2);
  const fade = SAMPLE_RATE * 0.9;
  for (let i = 0; i < total; i++) {
    const g = Math.min(1, (total - i) / fade) * 32767;
    out[i * 2] = Math.tanh(mix[0][i]!) * g;
    out[i * 2 + 1] = Math.tanh(mix[1][i]!) * g;
  }
  return out;
}

export async function measure(file: string) {
  const { stderr } = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-vn", "-af", `loudnorm=I=${TARGET_LUFS}:TP=-1.5:LRA=11:print_format=json`, "-f", "null", "-"]);
  return JSON.parse(stderr.slice(stderr.lastIndexOf("{"), stderr.lastIndexOf("}") + 1)) as Record<string, string>;
}

/** ナレーションと BGM を混ぜ、音量を基準値にそろえた WAV を書く */
export async function mixAudio(clips: Clip[][], timeline: Timeline, channel: Channel, seed: number, work: string): Promise<string> {
  const voice = new Int16Array(Math.ceil(timeline.duration * SAMPLE_RATE));
  timeline.scenes.forEach((scene, i) =>
    scene.lines.forEach((line, j) => voice.set(clips[i]![j]!.samples, Math.round(line.start * SAMPLE_RATE))));
  const voiceFile = join(work, "voice.wav");
  writeFileSync(voiceFile, encodeWav(voice));

  let bgm: string[];
  if (channel.bgm.file) bgm = ["-stream_loop", "-1", "-i", resolve(ROOT, channel.bgm.file)];
  else {
    const file = join(work, "bgm.wav");
    writeFileSync(file, encodeWav(composeBgm(timeline.duration, seed, timeline.scenes.slice(1).map((s) => s.start)), 2));
    bgm = ["-i", file];
  }

  const mixed = join(work, "mixed.wav");
  await run("ffmpeg", ["-y", "-i", voiceFile, ...bgm, "-filter_complex", [
    "[0]highpass=f=70,acompressor=threshold=-20dB:ratio=2.5:attack=8:release=120:makeup=1.6,aformat=channel_layouts=stereo,asplit[v][key]",
    `[1]aresample=${SAMPLE_RATE},aformat=channel_layouts=stereo,volume=${channel.bgm.volume}[b]`,
    "[b][key]sidechaincompress=threshold=0.03:ratio=4:attack=30:release=350[duck]",
    "[v][duck]amix=inputs=2:duration=first:normalize=0[out]",
  ].join(";"), "-map", "[out]", mixed]);

  // 基準値まで上げてからピークを抑え、抑えた分のずれを最後に補正する
  const limited = join(work, "limited.wav");
  const first = await measure(mixed);
  const gain = TARGET_LUFS - Number(first.input_i);
  const final = join(work, "final.wav");
  await run("ffmpeg", ["-y", "-i", mixed, "-af", `volume=${gain}dB,aresample=192000,alimiter=limit=0.8:level=0,aresample=${SAMPLE_RATE}`, limited]);
  const second = await measure(limited);
  await run("ffmpeg", ["-y", "-i", limited, "-af", `volume=${Math.min(TARGET_LUFS - Number(second.input_i), -1 - Number(second.input_tp))}dB`, final]);
  return final;
}
