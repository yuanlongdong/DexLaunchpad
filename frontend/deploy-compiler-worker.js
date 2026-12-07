self.onmessage = async (event) => {
  try {
    const input = event.data;
    self.postMessage({ type: "status", message: "后台线程正在加载 Solidity 0.8.26 编译器…" });

    // Load solc as one bundled ESM module. The unbundled esm.sh entry can
    // split the CommonJS/Emscripten wrapper from soljson and leave cwrap
    // unavailable in some mobile browsers.
    const module = await import("https://esm.sh/solc@0.8.26?bundle&target=es2022");
    const candidates = [module.default, module.solc, module];
    const solc = candidates.find((candidate) => typeof candidate?.compile === "function");
    if (!solc) {
      throw new Error("Solidity 编译器模块加载不完整：没有找到 compile() 接口。请刷新页面后重试。");
    }

    self.postMessage({ type: "status", message: "编译器已加载，正在编译 TokenFactory…" });
    const rawOutput = solc.compile(JSON.stringify(input));
    if (typeof rawOutput !== "string") {
      throw new Error("Solidity 编译器返回格式异常，请刷新页面后重试。");
    }
    const output = JSON.parse(rawOutput);
    const errors = (output.errors || []).filter((item) => item.severity === "error");
    if (errors.length) {
      self.postMessage({ type: "error", error: errors.map((item) => item.formattedMessage).join("\n") });
      return;
    }
    const artifact = output.contracts?.["src/factory/TokenFactory.sol"]?.TokenFactory;
    if (!artifact?.evm?.bytecode?.object) {
      self.postMessage({ type: "error", error: "编译完成，但没有生成 TokenFactory 部署字节码" });
      return;
    }
    self.postMessage({ type: "success", artifact });
  } catch (error) {
    self.postMessage({ type: "error", error: error?.message || String(error) });
  }
};
