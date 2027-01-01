import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, plain, type Channel, type Episode } from "./schema.ts";

export const SAMPLE_RATE = 48000;
const ENGINE = process.env.VOICEVOX_URL ?? "http://127.0.0.1:50021";
const CACHE = join(ROOT, ".cache", "voice");

export type Clip = { samples: Int16Array; credit: string; kana: string };

/** WAV の data チャンクを取り出す(48kHz・16bit・モノラルのみ) */
export function decodeWav(buf: Buffer): Int16Array {
  if (buf.toString("latin1", 0, 4) !== "RIFF") throw new Error("WAV ではない応答です");
  for (let at = 12; at + 8 <= buf.length; ) {
    const id = buf.toString("latin1", at, at + 4);
    const size = buf.readUInt32LE(at + 4);
    const body = at + 8;
    if (id === "fmt ") {
      const [channels, rate, bits] = [buf.readUInt16LE(body + 2), buf.readUInt32LE(body + 4), buf.readUInt16LE(body + 14)];
      if (channels !== 1 || rate !== SAMPLE_RATE || bits !== 16) throw new Error(`想定外の WAV 形式です: ${channels}ch ${rate}Hz ${bits}bit`);
    }
    if (id === "data") return new Int16Array(new Uint8Array(buf.subarray(body, body + size)).buffer);
    at = body + size + (size % 2);
  }
  throw new Error("WAV に data チャンクがありません");
}

export function encodeWav(samples: Int16Array, channels = 1): Buffer {
  const head = Buffer.alloc(44);
  const bytes = samples.byteLength;
  head.write("RIFF", 0); head.writeUInt32LE(36 + bytes, 4); head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(channels, 22);
  head.writeUInt32LE(SAMPLE_RATE, 24); head.writeUInt32LE(SAMPLE_RATE * channels * 2, 28);
  head.writeUInt16LE(channels * 2, 32); head.writeUInt16LE(16, 34);
  head.write("data", 36); head.writeUInt32LE(bytes, 40);
  return Buffer.concat([head, Buffer.from(samples.buffer, samples.byteOffset, bytes)]);
}

async function call(path: string, body?: unknown): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(ENGINE + path, body === undefined ? {} : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
  } catch (cause) {
    throw new Error(`VOICEVOX ENGINE(${ENGINE})に接続できません。docker compose up -d で起動してください`, { cause });
  }
  if (!res.ok) throw new Error(`VOICEVOX が ${res.status} を返しました: ${await res.text()}`);
  return res;
}

type Speaker = { name: string; styles: { id: number }[] };

async function synthesize(text: string, voice: Channel["voice"]): Promise<{ wav: Buffer; info: Omit<Clip, "samples"> }> {
  const speakers = (await (await call("/speakers")).json()) as Speaker[];
  const speaker = speakers.find((s) => s.styles.some((st) => st.id === voice.style));
  if (!speaker) throw new Error(`スタイル ID ${voice.style} の声が見つかりません`);
  const query = (await (await call(`/audio_query?speaker=${voice.style}&text=${encodeURIComponent(text)}`, {})).json()) as { kana: string };
  const res = await call(`/synthesis?speaker=${voice.style}`, {
    ...query, speedScale: voice.speed, intonationScale: voice.intonation, outputSamplingRate: SAMPLE_RATE, outputStereo: false,
  });
  return { wav: Buffer.from(await res.arrayBuffer()), info: { credit: `VOICEVOX:${speaker.name}`, kana: query.kana } };
}

/** 全セリフを音声にする。同じ文と設定なら前回の音声を使い回す */
export async function speak(episode: Episode, channel: Channel): Promise<Clip[][]> {
  mkdirSync(CACHE, { recursive: true });
  const scenes: Clip[][] = [];
  for (const scene of episode.scenes) {
    const clips: Clip[] = [];
    for (const line of scene.lines) {
      const text = line.read ?? plain(line.text);
      const base = join(CACHE, createHash("sha256").update(JSON.stringify([text, channel.voice])).digest("hex").slice(0, 24));
      // json を最後に書くので、これがあれば wav も書き終わっている
      if (!existsSync(`${base}.json`)) {
        const { wav, info } = await synthesize(text, channel.voice);
        writeFileSync(`${base}.wav`, wav);
        writeFileSync(`${base}.json`, JSON.stringify(info));
      }
      clips.push({ samples: decodeWav(readFileSync(`${base}.wav`)), ...(JSON.parse(readFileSync(`${base}.json`, "utf8")) as Omit<Clip, "samples">) });
    }
    scenes.push(clips);
  }
  return scenes;
}
