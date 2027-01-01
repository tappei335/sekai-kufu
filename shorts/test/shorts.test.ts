import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { composeBgm } from "../src/audio.ts";
import { checkScript, checkTiming } from "../src/check.ts";
import { buildMetadata } from "../src/metadata.ts";
import { ROOT, listEpisodes, loadChannel, loadEpisode, parseEpisode } from "../src/schema.ts";
import { buildTimeline, toSrt } from "../src/timeline.ts";
import { SAMPLE_RATE, decodeWav, encodeWav } from "../src/voice.ts";

const compare = { type: "compare", before: { label: "a", value: 1, unit: "日" }, after: { label: "b", value: 2, unit: "日" } };
const sample = (scene: object = {}) => parseEpisode({
  number: 1, subject: "s", title: "t", summary: "m",
  sources: [{ id: "x", title: "X", url: "https://example.com/" }],
  scenes: [
    { heading: "h", visual: compare, sources: ["x"], lines: ["*一*つ目", "次"] },
    { heading: "h", visual: compare, sources: ["x"], lines: ["終わり"], ...scene },
  ],
});

test("字幕は音声と同じ時刻に出て、場面は途切れずつながる", () => {
  const t = buildTimeline(sample(), [[1, 2], [3]]);
  const [a, b] = t.scenes;
  assert.equal(a!.start, 0);
  assert.equal(a!.end, b!.start);
  assert.equal(b!.end, t.duration);
  for (const [line, length] of [[a!.lines[0]!, 1], [a!.lines[1]!, 2], [b!.lines[0]!, 3]] as const) {
    assert.ok(Math.abs(line.end - line.start - length) < 1e-9);
  }
  assert.ok(a!.lines[1]!.start >= a!.lines[0]!.end && b!.lines[0]!.start > b!.start);
  assert.match(toSrt(t), /^1\n00:00:00,100 --> 00:00:01,100\n一つ目\n/);
});

test("数字に出典がない、出典が未定義、強調が閉じていない台本を止める", () => {
  const errors = (scene: object) => checkScript(sample(scene), ROOT).errors.join();
  assert.equal(errors({}), "");
  assert.match(errors({ sources: [] }), /出典がありません/);
  assert.match(errors({ sources: ["zzz"] }), /zzz/);
  assert.match(errors({ lines: ["*閉じない"] }), /強調/);
  assert.match(errors({ visual: { type: "illustration", file: "none.svg" } }), /素材がありません/);
  assert.match(checkScript(sample(), ROOT, [{ slug: "other", number: 1 }]).errors.join(), /other/);
});

test("180 秒を超えるとエラー、60 秒を超えると注意", () => {
  assert.equal(checkTiming({ duration: 181, scenes: [] }).errors.length, 1);
  const over60 = checkTiming({ duration: 61, scenes: [] });
  assert.deepEqual([over60.errors.length, over60.warnings.length], [0, 1]);
});

test("WAV を書いて読み戻せる", () => {
  const samples = Int16Array.from([0, 1, -32768, 32767]);
  assert.deepEqual(decodeWav(encodeWav(samples)), samples);
});

test("BGM は同じ番号なら同じ曲、違う番号なら違う曲になる", () => {
  const a = composeBgm(2, 1, [1]);
  assert.equal(a.length, 2 * SAMPLE_RATE * 2);
  assert.deepEqual(a, composeBgm(2, 1, [1]));
  assert.notDeepEqual(a, composeBgm(2, 2, [1]));
});

test("投稿情報は非公開で、出典と音声のクレジットを含む", () => {
  const m = buildMetadata(sample(), loadChannel(), ["VOICEVOX:青山龍星"]);
  assert.equal(m.status.privacyStatus, "private");
  assert.match(m.snippet.description, /https:\/\/example\.com\//);
  assert.match(m.snippet.description, /VOICEVOX:青山龍星/);
});

test("リポジトリ内の全エピソードとひな形が検査を通る", () => {
  for (const slug of [...listEpisodes(), "_template"]) {
    assert.deepEqual(checkScript(loadEpisode(slug), join(ROOT, "episodes", slug)).errors, [], slug);
  }
});
