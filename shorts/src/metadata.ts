import type { Channel, Episode } from "./schema.ts";

/** YouTube へ投稿するときの情報。項目名は YouTube Data API の videos.insert に合わせる */
export function buildMetadata(episode: Episode, channel: Channel, credits: string[]) {
  const photos = episode.scenes.flatMap((s) => (s.visual.type === "photo" ? [s.visual.credit] : []));
  const description = [
    episode.summary.trim(),
    "",
    "■ 出典",
    ...episode.sources.map((s) => `・${s.title}\n  ${s.url}`),
    "",
    "■ クレジット",
    ...new Set([...credits, ...photos]),
    "",
    channel.youtube.hashtags.map((t) => `#${t}`).join(" "),
  ].join("\n");
  return {
    snippet: { title: episode.title, description, tags: episode.tags, categoryId: channel.youtube.categoryId, defaultLanguage: "ja" },
    status: { privacyStatus: "private", selfDeclaredMadeForKids: false, containsSyntheticMedia: episode.containsSyntheticMedia },
  };
}
