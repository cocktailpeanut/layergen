"""Launch only the engine and data directories bundled with this installation."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from setup_studio import MLX_ENGINE, MLX_SHA, supports_mlx

ROOT = Path(__file__).resolve().parent


def mlx_installed():
    marker = MLX_ENGINE / ".studio-ready"
    if not supports_mlx() or not (MLX_ENGINE / "ming_layer/pipeline.py").is_file():
        return False
    try:
        if marker.read_text().strip() != MLX_SHA:
            return False
        manifest = json.loads((ROOT / "mlx-models.json").read_text())
        weights = ROOT / "data" / "mlx"
        return all((weights / entry["path"]).stat().st_size == entry["bytes"]
                   for entry in manifest["files"])
    except FileNotFoundError:
        return False


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", required=True, type=int)
    parser.add_argument("--offload", action="store_true")
    args = parser.parse_args()
    if not (ROOT / ".ready").is_file():
        raise SystemExit("Open Install in this launcher first.")
    import torch
    data = ROOT / "data"
    extension = data / "custom_nodes" / "ming_studio"
    extension.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(ROOT / "extension" / "__init__.py", extension / "__init__.py")
    shutil.copyfile(ROOT / "extension" / "mlx_split.py", extension / "mlx_split.py")
    command = [sys.executable, "-u", str(ROOT / "engine" / "main.py"),
               "--listen", "127.0.0.1", "--port", str(args.port),
               "--base-directory", str(data), "--front-end-root", str(ROOT / "web"),
               "--disable-all-custom-nodes", "--whitelist-custom-nodes", "ming_studio",
               "--offline", "--max-upload-size", "64",
               "--disable-auto-launch"]
    mps = getattr(torch.backends, "mps", None)
    accelerator = (torch.cuda.is_available() or (mps and mps.is_available())
                   or (hasattr(torch, "xpu") and torch.xpu.is_available()))
    mlx = not args.offload and mlx_installed()
    if args.offload or mlx or not torch.cuda.is_available():
        # On a discrete GPU, ComfyUI's default cache keeps the loaded models between splits and
        # releases them under RAM pressure; a repeat split then skips about 30 s of model loading.
        # Unified-memory Macs, CPU and offload runs reload instead to keep memory free.
        command.append("--cache-none")
    if mlx or not accelerator:
        command.append("--cpu")
    elif args.offload:
        command.extend(["--disable-dynamic-vram", "--lowvram", "--cpu-vae", "--disable-smart-memory"])
    os.chdir(ROOT / "engine")
    os.environ["HF_HOME"] = str(data / "download-cache")
    os.environ["HF_HUB_CACHE"] = str(data / "download-cache" / "hub")
    os.environ["HF_XET_CACHE"] = str(data / "download-cache" / "xet")
    os.environ["TORCH_HOME"] = str(data / "torch-cache")
    os.environ["MING_STUDIO_ROOT"] = str(ROOT)
    os.environ["MING_STUDIO_BACKEND"] = "mlx" if mlx else "comfy"
    if mlx:
        print("Layer inference uses Apple Metal (MLX). ComfyUI runs the server and queue on CPU.", flush=True)
    os.environ["MING_STUDIO_MEMORY"] = "offload" if args.offload and accelerator else "auto"
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["PYTHONNOUSERSITE"] = "1"
    if os.name == "nt":
        return subprocess.call(command)
    os.execv(sys.executable, command)


if __name__ == "__main__":
    sys.exit(main())
