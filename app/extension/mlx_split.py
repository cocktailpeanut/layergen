"""Execute the Mac split within ComfyUI's existing queue and cancellation lifecycle."""
import json
import logging
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
import uuid

from PIL import Image
from comfy.model_management import throw_exception_if_processing_interrupted
from comfy.utils import ProgressBar
import folder_paths


def run_pipeline(command, engine, log_path):
    progress = ProgressBar(12)
    with log_path.open("wb") as output, log_path.open(encoding="utf-8", errors="replace") as log:
        child = subprocess.Popen(command, cwd=engine, stdout=output, stderr=subprocess.STDOUT)
        partial = ""
        try:
            while True:
                throw_exception_if_processing_interrupted()
                status = child.poll()
                *lines, partial = (partial + log.read()).split("\n")
                for line in lines:
                    if line.startswith(("vision ", "llm ", "condition ", "denoise ")):
                        logging.info("MLX %s", line.rstrip())
                    step = re.match(r"denoise (\d+) / (\d+) seconds", line)
                    if step:
                        progress.update_absolute(int(step[1]), int(step[2]))
                if status is not None:
                    if status:
                        with log_path.open("rb") as failure:
                            failure.seek(max(0, log_path.stat().st_size - 1200))
                            detail = failure.read().decode(errors="replace").strip()
                        raise RuntimeError(f"MLX exited with status {status}. {detail}")
                    return
                time.sleep(0.25)
        finally:
            if child.poll() is None:
                child.terminate()
                try:
                    child.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait()


class MingStudioMLXSplit:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"job": ("STRING",), "prompt": ("STRING",),
                             "layers": ("INT", {"min": 1, "max": 32}),
                             "resolution": (["512", "1024"],),
                             "seed": ("INT", {"min": 0, "max": 2**53 - 1})}}

    RETURN_TYPES = ()
    OUTPUT_NODE = True
    FUNCTION = "split"
    CATEGORY = "Ming Studio"

    def split(self, job, prompt, layers, resolution, seed):
        if str(uuid.UUID(job)) != job:
            raise ValueError("Invalid studio job ID.")
        root = Path(os.environ["MING_STUDIO_ROOT"])
        source = Path(folder_paths.get_input_directory()) / "studio" / (job + ".png")
        output = Path(folder_paths.get_output_directory()) / "ming"
        output.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=output, prefix=".mlx-") as temporary:
            work = Path(temporary)
            prompt_path = work / "prompt.txt"
            prompt_path.write_text(prompt, encoding="utf-8")
            result = work / "result"
            command = [sys.executable, "-u", "-m", "ming_layer.pipeline", "--image", str(source),
                       "--prompt-file", str(prompt_path), "--out", str(result), "--layers", str(layers),
                       "--seed", str(seed), "--resolution", resolution, "--steps", "12", "--cfg", "2",
                       "--stream-dit", "--stream-refiners", "--ffn-chunk", "2048", "--vae-eval-resnets"]
            run_pipeline(command, root / "mlx-engine", work / "pipeline.log")
            report = json.loads((result / "result.json").read_text())
            ready = work / "layers"
            ready.mkdir()
            for index in range(1, layers + 1):
                path = result / f"layer-{index:02d}.png"
                with Image.open(path) as image:
                    if (image.format != "PNG" or image.mode != "RGBA"
                            or image.size != tuple(reversed(report["bucket"]))):
                        raise ValueError(f"MLX produced an invalid layer {index}.")
                    image.verify()
                path.rename(ready / f"layer_{index:02d}.png")
            throw_exception_if_processing_interrupted()
            ready.rename(output / job)
            logging.info("MLX completed %d layers in %.1f seconds", layers, report["total_s"])
        return ()
