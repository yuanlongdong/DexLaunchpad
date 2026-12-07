self.onmessage = async (event) => {
  try {
    const input = event.data;
    self.postMessage({ type: "status", message: "后台线程正在加载 Solidity 编译器…" });
    const module = await import("https://esm.sh/solc@0.8.26");
    const solc = module.default || module;
    self.postMessage({ type: "status", message: "后台线程正在编译 TokenFactory…" });
    const output = JSON.parse(solc.compile(JSON.stringify(input)));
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
