// "Worksheets" view: the worksheet generator runs unchanged in a frame on the
// same origin. It is loaded on the first visit (12 MB of fonts), follows the
// Studio theme, and on small screens grows with its content.
import { $ } from "./dom.js";

const NARROW = "(max-width: 860px)"; // the generator's own one-column breakpoint

export function initWorksheets() {
  const frame = $("#worksheets-frame");
  const root = document.documentElement;
  const narrow = matchMedia(NARROW);

  const doc = () => frame.contentDocument;
  const applyTheme = () => {
    if (doc()) doc().documentElement.dataset.theme = root.dataset.theme;
  };
  // Two columns: the frame has a fixed height and its panes scroll.
  // One column: no scrolling inside the page, the frame is as tall as its content.
  const applyHeight = () => {
    const body = doc()?.body;
    if (!body || !frame.offsetParent) return;
    frame.style.height = narrow.matches ? `${Math.ceil(body.scrollHeight)}px` : "";
    doc().documentElement.dataset.layout = narrow.matches ? "flow" : "panes";
  };

  frame.addEventListener("load", () => {
    if (!frame.getAttribute("src")) return;
    applyTheme();
    applyHeight();
    new ResizeObserver(applyHeight).observe(doc().body);
  });
  new MutationObserver(applyTheme).observe(root, { attributeFilter: ["data-theme"] });
  narrow.addEventListener("change", applyHeight);
  window.addEventListener("resize", applyHeight);

  return {
    open() {
      if (!frame.getAttribute("src")) frame.src = "/worksheets/";
      else applyHeight();
    },
  };
}
