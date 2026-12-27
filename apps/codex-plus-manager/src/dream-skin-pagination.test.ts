import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const page = readFileSync(new URL("../../../assets/inject/renderer-inject/96-dream-skin-page.js", import.meta.url), "utf8");

test("skin catalogs keep six readable cards per page without losing later themes", () => {
  const context = vm.createContext({ codexPlusDreamSkinPlatform: "windows", escapeHtml: String });
  vm.runInContext(`${page}\nthis.api = { state: codexPlusSkinState, local: codexPlusSkinLocalCards, catalog: codexPlusSkinCatalogCards };`, context);
  const { state, local, catalog } = context.api;
  const themes = Array.from({ length: 14 }, (_, index) => ({ name: `Theme ${index + 1}`, key: `theme-${index + 1}`, id: `theme-${index + 1}` }));
  state.data = { themes };
  state.market = { status: "ok", themes };
  state.community = { status: "ok", items: themes };
  for (const kind of ["local", "market", "community"]) {
    const render = () => kind === "local" ? local() : catalog(kind);
    let html = render();
    assert.equal((html.match(/class="codex-plus-skin-card"/g) || []).length, 6);
    assert.match(html, /第 1 \/ 3 页/);
    assert.doesNotMatch(html, /title="Theme 7"/);
    state.pages[kind] = 2;
    html = render();
    assert.match(html, /title="Theme 7"/);
    assert.match(html, /title="Theme 12"/);
    assert.doesNotMatch(html, /title="Theme 1"/);
    state.pages[kind] = 99;
    html = render();
    assert.match(html, /第 3 \/ 3 页/);
    assert.match(html, /title="Theme 14"/);
    assert.equal((html.match(/class="codex-plus-skin-card"/g) || []).length, 2);
  }
  // 一个目录的页码不改变另一个目录；刷新后主题变少时回到仍存在的页面。
  state.data.themes = themes.slice(0, 2);
  assert.match(local(), /title="Theme 1"/);
  assert.equal(state.pages.local, 1);
  assert.equal(state.pages.community, 3);
  state.pages.market = Number.NaN;
  assert.match(catalog("market"), /第 1 \/ 3 页/);
});
