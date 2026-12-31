// "Descriptions" view: builds a YouTube description section by section.
// Every section stays editable; each one, or all, can be regenerated.
import { api } from "./api.js";
import { $, h } from "./dom.js";

const STORAGE_KEY = "kanji-studio-description-v1";
const YOUTUBE_LIMIT = 5000;
const REQUIRED = { examples: "Examples", structure: "Kanji structure", usage: "Common usage" };
const OPTIONAL = new Set(["position", "grammar"]);
const FIXED = new Set(["header"]); // readings are facts: there is no other version

export function initDescriptions() {
  const el = {
    form: $("#desc-form"), input: $("#desc-input"), status: $("#desc-status"), suggestions: $("#desc-suggestions"), result: $("#desc-result"),
    category: $("#desc-category"), reading: $("#desc-reading"), count: $("#desc-count"), notice: $("#desc-notice"), sections: $("#desc-sections"),
    final: $("#desc-final"), chars: $("#desc-count-chars"), copy: $("#desc-copy"), regenerate: $("#desc-regenerate"), undo: $("#desc-undo"),
    copyStatus: $("#desc-copy-status"), save: $("#desc-save"),
  };
  let state = null; // { word, category, reading, categories, readings, examples, variants, sections: [{id,title,text}], leftOut, notices }
  let previous = null; // state before the last regeneration
  let requestId = 0;

  const finalText = () =>
    state.sections.filter((s) => !state.leftOut.includes(s.id)).map((s) => s.text.trim()).filter(Boolean).join("\n\n");

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* storage unavailable: the text stays until the page is closed */
    }
  }

  function setStatus(text, error = false) {
    el.status.textContent = text;
    el.status.className = `status${error ? " error" : ""}`;
  }

  function showSuggestions(words = []) {
    el.suggestions.replaceChildren(
      ...words.map((w) => h("button", { type: "button", lang: "ja", onclick: () => ((el.input.value = w), generate(w)) }, w)),
    );
  }

  // ---------------------------------------------------------- rendering

  const fit = (area) => {
    area.style.height = "auto";
    area.style.height = `${area.scrollHeight + 2}px`;
  };
  const fitAll = () => el.sections.querySelectorAll("textarea").forEach(fit);

  function renderFinal() {
    const text = finalText();
    el.final.textContent = text;
    el.chars.textContent = `${text.length.toLocaleString("en")} / ${YOUTUBE_LIMIT.toLocaleString("en")} characters`;
    el.chars.classList.toggle("over", text.length > YOUTUBE_LIMIT);
    for (const [id, name] of Object.entries(REQUIRED)) {
      const card = el.sections.querySelector(`[data-section="${id}"]`);
      const empty = !state.sections.find((s) => s.id === id)?.text.trim();
      const warning = card?.querySelector(".desc-warning");
      if (warning) {
        warning.hidden = !empty;
        warning.textContent = empty ? `${name} must not be empty. Write something, or press Regenerate.` : "";
      }
    }
  }

  function sectionCard(s) {
    const area = h("textarea", { id: `desc-text-${s.id}`, spellcheck: "false", rows: "2" });
    area.value = s.text;
    area.addEventListener("input", () => {
      s.text = area.value;
      fit(area);
      renderFinal();
      save();
    });
    const optional = OPTIONAL.has(s.id);
    const include = optional && h("input", { type: "checkbox", checked: !state.leftOut.includes(s.id) });
    const card = h(
      "div",
      { class: `panel desc-section${state.leftOut.includes(s.id) ? " left-out" : ""}`, dataset: { section: s.id } },
      h(
        "div",
        { class: "desc-section-head" },
        h("label", { class: "desc-title", for: area.id }, s.title),
        optional && h("label", { class: "check" }, include, "Include"),
        // Adverb grammar notes are facts too, with one version only.
        !FIXED.has(s.id) && !(s.id === "grammar" && state.category === "adv") &&
          h("button", { type: "button", class: "btn small", "aria-label": `Regenerate ${s.title}`, title: s.id === "examples" ? "Renews the sentences, their word lists and translations together" : null, onclick: () => regenerate(s.id) }, "Regenerate"),
      ),
      area,
      REQUIRED[s.id] && h("p", { class: "desc-warning", hidden: true }),
    );
    if (include) {
      include.addEventListener("change", () => {
        state.leftOut = include.checked ? state.leftOut.filter((id) => id !== s.id) : [...state.leftOut, s.id];
        card.classList.toggle("left-out", !include.checked);
        renderFinal();
        save();
      });
    }
    return card;
  }

  function render() {
    el.result.hidden = false;
    el.category.replaceChildren(...state.categories.map((c) =>
      h("option", { value: c.id, disabled: c.available === false }, `${c.label}${c.id === state.detected ? " (auto)" : c.available === false ? " – not possible for this word" : ""}`)));
    el.category.value = state.category;
    el.reading.replaceChildren(...state.readings.map((r) => h("option", { value: r }, r)));
    el.reading.value = state.baseReading;
    el.reading.disabled = state.readings.length < 2;
    el.count.value = String(state.examples);
    el.notice.hidden = !state.notices.length;
    el.notice.textContent = state.notices.join(" ");
    el.sections.replaceChildren(...state.sections.map(sectionCard));
    el.undo.disabled = !previous;
    fitAll();
    renderFinal();
  }

  // ---------------------------------------------------------- generating

  const request = (s) =>
    api.description({
      word: s.query,
      category: s.category ?? "",
      reading: s.baseReading ?? "",
      examples: s.examples,
      variants: Object.entries(s.variants).map(([id, n]) => `${id}:${n}`).join(","),
    });

  /** Runs one request; `apply` receives the answer unless a newer request started. */
  async function run(next, apply) {
    const id = ++requestId;
    el.regenerate.disabled = true;
    try {
      const data = await request(next);
      if (id !== requestId) return;
      apply(data);
      el.copyStatus.textContent = "";
      render();
      save();
    } catch (err) {
      if (id !== requestId) return;
      setStatus(err.message, true);
      showSuggestions(err.suggestions);
    } finally {
      if (id === requestId) el.regenerate.disabled = false;
    }
  }

  function fresh(query, options = {}) {
    return { query, examples: Number(el.count.value) || 2, variants: {}, leftOut: [], ...options };
  }

  const merge = (next, data) => ({
    ...next,
    word: data.word,
    category: data.category,
    detected: data.detected,
    baseReading: data.readings.find((r) => data.reading.startsWith(r)) ?? data.readings[0],
    categories: data.categories,
    readings: data.readings,
    notices: data.notices,
    sections: data.sections,
  });

  function generate(query, options) {
    const text = query.trim();
    showSuggestions();
    if (!text) return setStatus("Enter a word.", true);
    setStatus("Generating…");
    const next = fresh(text, options);
    return run(next, (data) => {
      previous = state;
      state = merge(next, data);
      setStatus(`${data.word}（${data.reading}） – ${data.meaning}`);
    });
  }

  /** Replaces the given sections with another version and keeps all others as edited. */
  function regenerate(id) {
    const ids = id ? [id] : ["examples", "usage", "position", "grammar", "explanation", "structure", "hashtags"];
    const variants = { ...state.variants };
    for (const key of ids) variants[key] = (variants[key] ?? 0) + 1;
    replaceSections({ ...state, variants }, id ? ids : null);
  }

  function replaceSections(next, ids) {
    const changes = (sectionId) => !ids || ids.includes(sectionId);
    return run(next, (data) => {
      // Text typed while the request was running is kept too.
      const current = new Map(state.sections.map((s) => [s.id, s]));
      previous = structuredClone(state);
      state = { ...merge(next, data), leftOut: state.leftOut };
      state.sections = data.sections.map((s) => (changes(s.id) || !current.has(s.id) ? s : current.get(s.id)));
    });
  }

  // -------------------------------------------------------------- events

  el.form.addEventListener("submit", (e) => {
    e.preventDefault();
    generate(el.input.value);
  });
  for (const b of document.querySelectorAll("#desc-examples button")) {
    b.addEventListener("click", () => {
      el.input.value = b.textContent;
      generate(b.textContent);
    });
  }
  el.category.addEventListener("change", () => generate(state.query, { category: el.category.value, baseReading: state.baseReading }));
  el.reading.addEventListener("change", () => generate(state.query, { baseReading: el.reading.value }));
  el.count.addEventListener("change", () => replaceSections({ ...state, examples: Number(el.count.value) }, ["examples"]));
  el.regenerate.addEventListener("click", () => regenerate());
  el.undo.addEventListener("click", () => {
    if (!previous) return;
    requestId++; // drop an answer that is still on its way
    [state, previous] = [previous, null];
    el.regenerate.disabled = false;
    el.input.value = state.query;
    setStatus("Restored the previous version.");
    render();
    save();
  });
  el.copy.addEventListener("click", async () => {
    const text = finalText();
    let copied = true;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Clipboard access refused: select the text so Ctrl+C works.
      getSelection().selectAllChildren(el.final);
      copied = document.execCommand("copy");
    }
    el.copyStatus.className = `export-status${copied ? "" : " error"}`;
    el.copyStatus.textContent = copied ? "Copied. Paste it into YouTube." : "Copying was blocked. The text is selected: press Ctrl+C.";
  });
  el.save.addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob([`${finalText()}\n`], { type: "text/plain;charset=utf-8" }));
    h("a", { href: url, download: `${state.word}_description.txt` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    el.copyStatus.className = "export-status";
    el.copyStatus.textContent = `Saved as ${state.word}_description.txt.`;
  });
  // Text areas have no height while the tab is hidden, and rewrap when resized.
  let width = 0;
  new ResizeObserver(() => {
    if (el.sections.clientWidth === width) return;
    width = el.sections.clientWidth;
    if (width) fitAll();
  }).observe(el.sections);

  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (saved?.query && Array.isArray(saved.sections) && Array.isArray(saved.leftOut)) {
      state = saved;
      // Drafts from before translations moved into the examples: keep the text.
      const old = state.sections.find((s) => s.id === "translation");
      const examples = state.sections.find((s) => s.id === "examples");
      if (old && examples) {
        examples.text = `${examples.text}\n\n${old.text}`;
        state.sections = state.sections.filter((s) => s !== old);
      }
      el.input.value = saved.query;
      setStatus(`Your last description: ${saved.word}`);
      render();
    }
  } catch {
    localStorage.removeItem(STORAGE_KEY);
  }
}
