const fs = require("fs")
const path = require("path")
const os = require("os")
const model = require("./app/models.json")
const mlxModel = require("./app/mlx-models.json")

function hasWeights(folder, manifest) {
  return manifest.files.every((file) => {
    try {
      return fs.statSync(path.join(__dirname, "app", "data", folder, file.path)).size === file.bytes
    } catch {
      return false
    }
  })
}

module.exports = {
  version: "7.0",
  title: "LayerGen",
  description: "Local image decomposition with an embedded ComfyUI engine.",
  icon: "icon.png",
  menu: async (kernel, info) => {
    for (const [script, label] of [
      ["install.js", "Installing"],
      ["update.js", "Updating"],
      ["reset.js", "Resetting"],
    ]) {
      if (info.running(script))
        return [{ default: true, icon: "fa-solid fa-terminal", text: label, href: script }]
    }
    if (info.running("start.js")) {
      const runtime = info.local("start.js")
      const terminal = { icon: "fa-solid fa-terminal", text: "Terminal", href: "start.js" }
      return runtime && runtime.url
        ? [
            {
              default: true,
              icon: "fa-solid fa-layer-group",
              text: "Open Studio",
              href: runtime.url,
            },
            terminal,
          ]
        : [{ ...terminal, default: true }]
    }
    const comfyInstalled = hasWeights("models", model)
    const mlxInstalled = process.platform === "darwin" && process.arch === "arm64" &&
      Number(os.release().split(".")[0]) >= 23 && info.exists("app/mlx-engine/.studio-ready") &&
      fs.readFileSync(path.join(__dirname, "app/mlx-engine/.studio-ready"), "utf8").trim() === mlxModel.runtime_revision &&
      info.exists("app/mlx-engine/ming_layer/pipeline.py") &&
      hasWeights("mlx", mlxModel)
    const installed =
      info.exists("app/.ready") &&
      info.exists("app/engine/main.py") &&
      info.exists("app/env/pyvenv.cfg") &&
      (mlxInstalled || comfyInstalled)
    return [
      installed
        ? { default: true, icon: "fa-solid fa-play", text: "Start", href: "start.js" }
        : { default: true, icon: "fa-solid fa-download", text: "Install", href: "install.js" },
      ...(installed && comfyInstalled
        ? [
            {
              icon: "fa-solid fa-memory",
              text: "Start with CPU offload",
              href: "start.js",
              params: { mode: "offload" },
            },
          ]
        : []),
      { icon: "fa-solid fa-arrows-rotate", text: "Update", href: "update.js" },
      {
        icon: "fa-solid fa-rotate-left",
        text: "Reset runtime",
        href: "reset.js",
        confirm: "Remove this app's private runtime? Your models and images will be kept.",
      },
    ]
  },
}
