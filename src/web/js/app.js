// App bootstrap: theme and the four tabs (each has a URL: #learn, #video, …).
import { initDescriptions } from "./descriptions.js";
import { $ } from "./dom.js";
import { initLearn } from "./learn.js";
import { initStudio } from "./studio.js";
import { initTheme } from "./theme.js";
import { initWorksheets } from "./worksheets.js";

initTheme();

const views = {
  learn: { tab: $("#tab-learn"), panel: $("#view-learn") },
  video: { tab: $("#tab-video"), panel: $("#view-video") },
  worksheets: { tab: $("#tab-worksheets"), panel: $("#view-worksheets") },
  descriptions: { tab: $("#tab-descriptions"), panel: $("#view-descriptions") },
};

const studio = initStudio();
const worksheets = initWorksheets();
initDescriptions();

function show(name, { focus = false } = {}) {
  if (!views[name]) name = "learn";
  for (const [key, v] of Object.entries(views)) {
    const active = key === name;
    v.tab.setAttribute("aria-selected", String(active));
    v.tab.tabIndex = active ? 0 : -1;
    v.panel.hidden = !active;
  }
  if (name !== "video") studio.pause();
  if (name === "worksheets") worksheets.open();
  if (location.hash !== `#${name}`) history.replaceState(null, "", `#${name}`);
  if (focus) views[name].tab.focus();
}

initLearn({
  onMakeVideo(word, suggestions) {
    show("video");
    window.scrollTo({ top: 0 });
    studio.open(word, suggestions);
  },
});

for (const [name, v] of Object.entries(views)) v.tab.addEventListener("click", () => show(name));

// Arrow keys move between tabs (WAI-ARIA tabs pattern).
$(".tabs").addEventListener("keydown", (e) => {
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  const names = Object.keys(views);
  const current = names.findIndex((n) => !views[n].panel.hidden);
  const step = e.key === "ArrowRight" ? 1 : -1;
  show(names[(current + step + names.length) % names.length], { focus: true });
});

window.addEventListener("hashchange", () => show(location.hash.slice(1)));
show(location.hash.slice(1) || "learn");
$("#lookup-input").focus({ preventScroll: true });
