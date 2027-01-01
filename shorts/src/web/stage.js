// 時刻を渡すと、その瞬間の画面を組み立てる。CSS アニメーションは止めておき、時刻を直接指定する。
// 実時間に頼らないので、何度書き出しても同じ映像になる。
const ILLUSTRATION_CSS = `
  :host { display: block; }
  svg { width: 1080px; height: 1920px; display: block; }
  .pop, .rise, .fade, .draw, .sway { transform-box: fill-box; transform-origin: center; animation-delay: var(--d, 0s); animation-fill-mode: both; }
  .pop { animation-name: pop; animation-duration: .42s; animation-timing-function: cubic-bezier(.3, 1.5, .5, 1); }
  .rise { animation-name: rise; animation-duration: .5s; animation-timing-function: cubic-bezier(.2, .9, .3, 1.1); }
  .fade { animation-name: fade; animation-duration: .5s; }
  .draw { stroke-dasharray: 1; animation-name: draw; animation-duration: .7s; }
  .sway { animation: sway 2.4s ease-in-out infinite alternate; }
  @keyframes pop { from { opacity: 0; transform: scale(.3); } }
  @keyframes rise { from { opacity: 0; transform: translateY(90px); } }
  @keyframes fade { from { opacity: 0; } }
  @keyframes draw { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; } }
  @keyframes sway { from { transform: rotate(-2.5deg); } to { transform: rotate(2.5deg); } }
`;
const ENTER = 0.28;
const layers = [];

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

function art(visual) {
  const box = el("div", "art");
  if (visual.type === "illustration") {
    box.attachShadow({ mode: "open" }).innerHTML = `<style>${ILLUSTRATION_CSS}</style>${visual.svg}`;
  } else if (visual.type === "photo") {
    const img = el("img", "photo");
    img.src = visual.src;
    box.append(img, el("div", "shade"), el("div", "credit", visual.credit));
  } else {
    box.classList.add("compare");
    const max = Math.max(visual.before.value, visual.after.value);
    ["before", "after"].forEach((key, i) => {
      const { label, value, unit } = visual[key];
      const row = el("div", `bar ${key}`);
      const number = el("div", "value", String(value));
      number.append(el("small", "", unit));
      const bar = el("i");
      bar.style.width = `${(value / max) * 100}%`;
      for (const node of [row, bar]) node.style.animationDelay = i === 0 ? "0s" : "var(--l1, .6s)";
      row.append(el("div", "label", label), number, bar);
      box.append(row);
    });
  }
  return box;
}

window.setup = async ({ number, subject, scenes }) => {
  const stage = document.getElementById("stage");
  const plate = el("div", "plate");
  plate.append(el("b", "", `No.${String(number).padStart(3, "0")}`), el("span", "", subject));

  scenes.forEach((scene, i) => {
    const box = el("div", "scene");
    box.style.zIndex = i;
    scene.lines.forEach((line, j) => box.style.setProperty(`--l${j}`, `${(line.start - scene.start).toFixed(3)}s`));
    const heading = el("h1", "heading", scene.heading);
    heading.style.color = scene.headingColor === "ink" ? "var(--ink)" : "#fff";
    box.append(art(scene.visual), heading);
    stage.append(box);
    // 次の場面が重なり終わるまで下に残す
    layers.push({ node: box, start: scene.start, end: scene.end + (i < scenes.length - 1 ? ENTER : 1), enter: i > 0 });
    scene.lines.forEach((line, j) => {
      const caption = el("div", "caption");
      const p = el("p");
      line.text.split("*").forEach((part, k) => p.append(k % 2 ? el("em", "", part) : part));
      caption.append(p);
      stage.append(caption);
      layers.push({ node: caption, start: line.start, end: scene.lines[j + 1]?.start ?? scene.end, caption: `場面 ${i + 1} の ${j + 1} 行目「${line.text}」` });
    });
  });
  stage.append(plate);

  const text = document.body.textContent + scenes.map((s) => s.visual.svg ?? "").join("");
  await Promise.all(['900 68px "Zen Kaku Gothic New"', '400 104px "Dela Gothic One"'].map((font) => document.fonts.load(font, text)));
  await Promise.all([...document.images].map((img) => img.decode()));

  const problems = [];
  for (const { node, caption } of layers) {
    if (caption && (node.firstChild.offsetHeight > 200 || node.scrollWidth > node.clientWidth)) problems.push(`${caption} の字幕が 2 行に収まりません`);
  }
  document.querySelectorAll(".heading").forEach((h, i) => {
    if (h.offsetHeight > 255 || h.scrollWidth > h.clientWidth) problems.push(`場面 ${i + 1} の見出しが 2 行に収まりません`);
  });
  return problems;
};

window.seek = (t) => {
  for (const layer of layers) {
    const visible = t >= layer.start && t < layer.end;
    layer.node.style.display = visible ? "" : "none";
    if (!visible) continue;
    if (layer.enter) {
      const p = Math.min(1, (t - layer.start) / ENTER);
      layer.node.style.clipPath = p < 1 ? `inset(${((1 - p) ** 3 * 100).toFixed(2)}% 0 0 0)` : "";
    }
    const roots = [...layer.node.querySelectorAll(".art")].map((a) => a.shadowRoot).filter(Boolean);
    for (const anim of [layer.node.getAnimations({ subtree: true }), ...roots.map((r) => r.getAnimations())].flat()) {
      anim.pause();
      anim.currentTime = (t - layer.start) * 1000;
    }
  }
};
