import { spawn, type ChildProcess } from "node:child_process";

/** コマンドを実行し、標準出力と標準エラーを返す */
export function run(cmd: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return new Promise((ok, fail) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    p.stdout.on("data", (d) => (stdout += d));
    p.stderr.on("data", (d) => (stderr += d));
    p.on("error", (e) => fail(new Error(`${cmd} を起動できません`, { cause: e })));
    p.on("close", (code) => (code === 0 ? ok({ stdout, stderr }) : fail(new Error(`${cmd} が失敗しました\n${stderr.slice(-2000)}`))));
  });
}

/** JPEG を順に受け取って動画にする ffmpeg */
export function encoder(file: string, fps: number): { child: ChildProcess; done: Promise<void> } {
  const child = spawn("ffmpeg", [
    "-y", "-loglevel", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(fps), "-i", "-",
    "-vf", "scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p",
    "-c:v", "libx264", "-preset", "medium", "-crf", "17", "-threads", "2",
    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", file,
  ], { stdio: ["pipe", "ignore", "pipe"] });
  let stderr = "";
  child.stderr!.on("data", (d) => (stderr += d));
  child.stdin!.on("error", () => {}); // 途中終了の理由は done 側で stderr 付きで報告する
  const done = new Promise<void>((ok, fail) => {
    child.on("error", fail);
    child.on("close", (code) => (code === 0 ? ok() : fail(new Error(`ffmpeg が失敗しました\n${stderr}`))));
  });
  done.catch(() => {});
  return { child, done };
}
