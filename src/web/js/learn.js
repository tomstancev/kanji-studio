// "Learn" view: kanji lookup with readings, meanings, vocabulary and
// example sentences. Vocabulary and sentences are shown in Japanese only.
import { api } from "./api.js";
import { $, h, icon } from "./dom.js";

/** A reading such as "あか.るい" (okurigana after the dot) or "-ぐるま" (affix). */
function readingChip(r) {
  let text = r.reading;
  const leading = text.startsWith("-");
  const trailing = text.endsWith("-");
  text = text.replace(/^-|-$/g, "");
  const [stem, okurigana] = text.split(".");
  const title = r.special
    ? "Special reading: used only in a few specific words"
    : leading || trailing
      ? "Used only as part of a word"
      : null;
  return h(
    "span",
    { class: `reading${r.special ? " special" : ""}`, lang: "ja", title },
    leading && h("span", { class: "affix", "aria-hidden": "true" }, "‐"),
    stem,
    okurigana && h("span", { class: "okurigana" }, okurigana),
    trailing && h("span", { class: "affix", "aria-hidden": "true" }, "‐"),
  );
}

function readingRow(kind, readings) {
  const labels = {
    on: ["On'yomi", "音読み"],
    kun: ["Kun'yomi", "訓読み"],
  };
  const [label, ja] = labels[kind];
  return h(
    "div",
    { class: `reading-row ${kind}` },
    h("div", { class: "reading-label" }, label, h("small", { lang: "ja" }, ja)),
    readings.length
      ? h("div", { class: "chips" }, readings.map(readingChip))
      : h("div", { class: "reading-none" }, "—"),
  );
}

function legend(k) {
  const all = [...k.readings.on, ...k.readings.kun];
  const items = [];
  if (k.readings.kun.some((r) => r.reading.includes("."))) {
    items.push(h("span", {}, h("span", { class: "reading", lang: "ja" }, "あか", h("span", { class: "okurigana" }, "るい")), "faded kana are okurigana"));
  }
  if (all.some((r) => r.special)) {
    items.push(h("span", {}, h("span", { class: "reading special", lang: "ja" }, "あん"), "special reading (only in a few words)"));
  }
  if (!items.length) return null;
  return h("div", { class: "legend" }, items.flatMap((el, i) => (i ? ["  ·  ", el] : [el])));
}

function metaTags(k) {
  const tags = [];
  if (k.strokes) tags.push(`${k.strokes} strokes`);
  if (k.gradeLabel) tags.push(k.gradeLabel);
  tags.push(k.joyo ? "Jōyō kanji" : "Not in the jōyō list");
  return h("div", { class: "kanji-meta" }, tags.map((t) => h("span", { class: "tag" }, t)));
}

function kanjiCard(k, onMakeVideo) {
  if (!k.found) {
    return h(
      "article",
      { class: "kanji-card not-found" },
      h("div", { class: "kanji-glyph", lang: "ja" }, k.char),
      h("p", {}, "No dictionary data was found for this character."),
    );
  }
  const vocabulary = k.vocabulary.map((v) => v.text);
  const left = h(
    "div",
    {},
    h(
      "div",
      { class: "kanji-head" },
      h("div", { class: "kanji-glyph", lang: "ja" }, k.char),
      h("div", {}, h("p", { class: "kanji-meaning" }, k.meanings.join(", ") || "—"), metaTags(k)),
    ),
    h("div", { class: "readings" }, readingRow("on", k.readings.on), readingRow("kun", k.readings.kun)),
    legend(k),
    h(
      "div",
      { class: "card-actions" },
      h(
        "button",
        {
          type: "button",
          class: "btn",
          disabled: !k.hasStrokeData || null,
          title: k.hasStrokeData ? null : "No stroke-order data for this character",
          onclick: () => onMakeVideo(k.char, [k.char, ...vocabulary]),
        },
        icon("video"),
        "Make a stroke-order video",
      ),
    ),
  );

  const right = h(
    "div",
    {},
    h("h3", { class: "section-title" }, "Vocabulary"),
    vocabulary.length
      ? h("ul", { class: "vocab", lang: "ja" }, vocabulary.map((w) => h("li", {}, w)))
      : h("p", { class: "empty-note" }, "No common vocabulary found."),
    h("h3", { class: "section-title" }, "Example sentences"),
    k.sentences.length
      ? h("ul", { class: "sentences", lang: "ja" }, k.sentences.map((s) => h("li", {}, s.text)))
      : h("p", { class: "empty-note" }, "No example sentences found."),
  );
  return h("article", { class: "kanji-card", "aria-label": `Kanji ${k.char}` }, left, right);
}

export function initLearn({ onMakeVideo }) {
  const form = $("#lookup-form");
  const input = $("#lookup-input");
  const status = $("#lookup-status");
  const results = $("#results");
  let requestId = 0;

  async function lookup(q) {
    const text = q.trim();
    if (!text) {
      status.textContent = "Enter one or more kanji.";
      status.className = "status error";
      return;
    }
    const id = ++requestId;
    status.textContent = "Looking up…";
    status.className = "status";
    try {
      const data = await api.lookup(text);
      if (id !== requestId) return;
      results.replaceChildren(...data.kanji.map((k) => kanjiCard(k, onMakeVideo)));
      const n = data.kanji.length;
      status.textContent = data.truncated
        ? `Showing the first ${n} kanji.`
        : `${n} kanji found.`;
    } catch (err) {
      if (id !== requestId) return;
      results.replaceChildren();
      status.textContent = err.message;
      status.className = "status error";
    }
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    lookup(input.value);
  });
  for (const b of document.querySelectorAll("[data-example]")) {
    b.addEventListener("click", () => {
      input.value = b.dataset.example;
      lookup(b.dataset.example);
    });
  }
  return { lookup };
}
