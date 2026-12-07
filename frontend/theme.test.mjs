import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const pages = ["index.html", "create-token.html", "create-liquidity.html", "manage-liquidity.html"];
for (const page of pages) {
  const html = readFileSync(new URL(page, import.meta.url), "utf8");
  assert.match(html, /<script src="\.\/theme\.js"><\/script>/, page + " must load shared theme controller");
  assert.match(html, /id="theme-toggle"/, page + " must expose a theme toggle");
}
const controller = readFileSync(new URL("./theme.js", import.meta.url), "utf8");
assert.match(controller, /\|\| "dark"/, "dark must be the default theme");
assert.match(controller, /localStorage\.setItem\(storageKey, theme\)/, "theme choice must persist");
const css = readFileSync(new URL("./create-token.css", import.meta.url), "utf8");
for (const selector of [".panel", "input", ".notice", ".status", ".topbar-nav"]) {
  assert.ok(css.includes(':root[data-theme="light"] ' + selector), "missing light theme coverage for " + selector);
}
console.log("Theme coverage tests passed for all four pages.");
