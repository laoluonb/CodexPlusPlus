import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { it } from "node:test";
import { readAppSource } from "./app-source.test-helper.ts";

it("禁用广告后，启动仍加载工具列表且不请求广告", async () => {
  const source = readAppSource();
  const effect = source.slice(source.indexOf("    void refreshTools(true);"));
  const startup = effect.slice(0, effect.indexOf("  }, []);"));
  const events: string[] = [];
  let releaseAds!: () => void;
  const pendingAds = new Promise<void>((resolve) => { releaseAds = resolve; });
  const noOp = async () => {};
  const dependencies = {
    refreshTools: async () => { events.push("tools"); },
    run: async (task: () => Promise<unknown>) => await task(),
    call: async () => ({ showUpdate: false }),
    consumePendingManagerNavigation: async () => false,
    setRoute: noOp,
    checkUpdate: noOp,
    refreshOverview: noOp,
    refreshAds: async () => { events.push("ads"); await pendingAds; },
    refreshSettings: async () => { events.push("settings"); return null; },
    setupChecking: false,
    resolveSetupAutoOpen: async () => false,
    markSetupSeen: noOp,
    setSetupOpen: noOp,
    setWizardOpen: noOp,
    setSetupChecking: noOp,
    setSettingsFocus: noOp,
    refreshEnvConflicts: noOp,
    refreshProviderSyncTargets: noOp,
    refreshPendingProviderImport: noOp,
    refreshPendingDreamSkinCommunity: noOp,
    refreshPendingExtensionInstall: noOp,
    refreshPendingResourceImport: noOp,
    releaseMainWindowWhenHidden: () => { events.push("release"); },
  };
  // 仅去掉 TS 泛型，让实际启动 effect 在受控异步依赖中运行。
  new Function(...Object.keys(dependencies), startup.replace(/call<StartupResult>/g, "call"))(
    ...Object.values(dependencies),
  );
  try {
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(events.includes("ads"), false, "fork 不应请求广告");
    assert.ok(events.includes("tools"), "工具列表应在启动时加载");
    assert.ok(events.includes("settings"));
    assert.ok(events.includes("release"));
  } finally {
    releaseAds();
  }
});
