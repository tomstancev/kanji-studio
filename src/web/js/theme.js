// White / Dark theme switch. White is the default; the choice is remembered.

const STORAGE_KEY = "kanji-studio-theme";
const THEME_COLORS = { light: "#ffffff", dark: "#111113" };

export function initTheme() {
  const buttons = [...document.querySelectorAll("[data-theme-choice]")];
  const meta = document.querySelector('meta[name="theme-color"]');

  const apply = (theme) => {
    document.documentElement.dataset.theme = theme;
    for (const b of buttons) b.setAttribute("aria-pressed", String(b.dataset.themeChoice === theme));
    meta?.setAttribute("content", THEME_COLORS[theme]);
  };

  apply(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
  for (const b of buttons) {
    b.addEventListener("click", () => {
      const theme = b.dataset.themeChoice === "dark" ? "dark" : "light";
      apply(theme);
      try {
        localStorage.setItem(STORAGE_KEY, theme);
      } catch {
        /* storage unavailable: the theme still applies for this visit */
      }
    });
  }
}
