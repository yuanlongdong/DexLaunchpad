(() => {
  const storageKey = "dexlaunchpad-theme";
  const root = document.documentElement;
  let theme = localStorage.getItem(storageKey) || "dark";
  const button = document.getElementById("theme-toggle");
  const apply = () => {
    root.dataset.theme = theme;
    if (!button) return;
    const light = theme === "light";
    const icon = document.getElementById("theme-icon");
    const label = document.getElementById("theme-label");
    if (icon) icon.textContent = light ? "☾" : "☼";
    if (label) label.textContent = light ? "浅色" : "深色";
    button.setAttribute("aria-label", light ? "切换到深色主题" : "切换到浅色主题");
  };
  if (button) button.addEventListener("click", () => {
    theme = theme === "dark" ? "light" : "dark";
    localStorage.setItem(storageKey, theme);
    apply();
  });
  apply();
})();