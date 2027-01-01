import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { z } from "zod";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const Line = z
  .union([z.string().min(1), z.strictObject({ text: z.string().min(1), read: z.string().min(1).optional() })])
  .transform((v) => (typeof v === "string" ? { text: v, read: undefined } : v));

const Side = z.strictObject({ label: z.string(), value: z.number().positive(), unit: z.string() });

const Visual = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("illustration"), file: z.string() }),
  z.strictObject({ type: z.literal("photo"), file: z.string(), credit: z.string().min(1) }),
  z.strictObject({ type: z.literal("compare"), before: Side, after: Side }),
]);

const Scene = z.strictObject({
  heading: z.string().min(1),
  headingColor: z.enum(["ink", "white"]).default("white"),
  visual: Visual,
  lines: z.array(Line).min(1),
  sources: z.array(z.string()).default([]),
});

const Episode = z.strictObject({
  number: z.number().int().positive(),
  subject: z.string().min(1),
  title: z.string().min(1).max(100),
  summary: z.string().min(1),
  tags: z.array(z.string()).default([]),
  // 本物と見分けにくい合成・改変表現を含むときだけ true(YouTube の申告項目)
  containsSyntheticMedia: z.boolean().default(false),
  sources: z.array(z.strictObject({ id: z.string(), title: z.string(), url: z.url() })).min(1),
  scenes: z.array(Scene).min(2),
});

const Channel = z.strictObject({
  name: z.string(),
  voice: z.strictObject({ style: z.number().int(), speed: z.number().default(1), intonation: z.number().default(1) }),
  bgm: z.strictObject({ volume: z.number().min(0).max(1), file: z.string().optional() }),
  youtube: z.strictObject({ categoryId: z.string(), hashtags: z.array(z.string()) }),
});

export type Episode = z.infer<typeof Episode>;
export type Channel = z.infer<typeof Channel>;

function read<T>(schema: z.ZodType<T>, file: string): T {
  if (!existsSync(file)) throw new Error(`ファイルがありません: ${file}`);
  const result = schema.safeParse(parse(readFileSync(file, "utf8")));
  if (!result.success) throw new Error(`${file} の書き方に誤りがあります\n${z.prettifyError(result.error)}`);
  return result.data;
}

export const episodeDir = (slug: string) => join(ROOT, "episodes", slug);
export const loadChannel = () => read(Channel, join(ROOT, "channel.yaml"));
export const parseEpisode = (raw: unknown) => Episode.parse(raw);
export const loadEpisode = (slug: string) => read(Episode, join(episodeDir(slug), "episode.yaml"));

export function listEpisodes(): string[] {
  return readdirSync(join(ROOT, "episodes"), { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("_"))
    .map((d) => d.name);
}

/** 字幕の強調記号(*語句*)を外した文字列 */
export const plain = (text: string) => text.replaceAll("*", "");
