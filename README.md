# LayerGen

https://github.com/user-attachments/assets/54b82490-960f-40c2-9d89-a570f07f174d

[![Install with Pinokio](https://badges.pinokio.co/install.svg)](https://pinokio.co/resolve?url=https://github.com/cocktailpeanut/layergen)

A standalone Pinokio app that separates an image into transparent PNG layers with inclusionAI’s Ming-Image-0.2-Design-Layer. Its browser interface, ComfyUI engine, Python environment, models, uploads and outputs live inside this launcher.

## Run with 1-Click Launch (Recommended)

Install and run LayerGen in one click from its [Pinokio page](https://pinokio.co/apps/github-com-cocktailpeanut-layergen).

## Run Manually

You need `git`, [uv](https://docs.astral.sh/uv/getting-started/installation/), the Hugging Face CLI (`pip install -U "huggingface_hub[cli]"` provides the `hf` command) and Python 3 to run the installer. The models take 19.24 GB, or 37.63 GB on Apple Silicon with macOS 14 or later, plus space for the engine and Python packages.

### Install

```bash
git clone https://github.com/cocktailpeanut/layergen.git
cd layergen/app
python setup_studio.py
```

The installer clones ComfyUI v0.47.0 into `app/engine`, creates a Python 3.12 environment in `app/env` with PyTorch (the CUDA build on NVIDIA GPUs), then downloads the model weights into `app/data` and checks each against a pinned SHA-256. On Apple Silicon with macOS 14 or later it also installs the MLX engine and downloads its weights in place of the ComfyUI ones. Interrupted downloads resume when you run it again.

### Launch

On macOS or Linux:

```bash
env/bin/python serve.py --port 8188
```

On Windows:

```bash
env\Scripts\python serve.py --port 8188
```

Open http://127.0.0.1:8188 in your browser. With the ComfyUI weights (anywhere except Apple Silicon Macs on macOS 14 or later), add `--offload` to use ComfyUI's low-VRAM mode with CPU offload.

To update, run `git pull` in the `layergen` folder, then `python setup_studio.py` again in `app`.

## Use the studio

The bar across the top holds the current canvas and the main controls. Click the canvas name to switch directly to a recent canvas. A checkmark identifies the current one. Choose **All canvases…** to search the saved list by name. The same menu offers **New canvas**, **Rename…**, and **Save a copy…**. **Add image** picks a PNG, JPEG or WebP from your computer. The bar also has undo and redo, zoom (**−**, the zoom level with Zoom to fit, Zoom to selection and 100%, and **+**), **Commands** for every other action, the sun/moon button to switch between light and dark, and **?** for a sheet of shortcuts and gestures. The studio follows your system's light or dark setting until you choose one; your choice is remembered in that browser. On narrow screens it keeps the canvas name, Add image, undo, zoom, Commands and help.

You can also drop or paste a PNG, JPEG or WebP onto the canvas. Select the image, type what you want to separate, and press **Enter**. An empty prompt runs an automatic split. Double-click empty space to add a background. Drag a layer onto it, or copy and paste the layer. **Try the room study** opens a room and a shoreline with a prepared six-layer split. Choose **Run live split** on the room to run the model yourself.

**⌘-click** on Mac or **Ctrl-click** on Windows and Linux to add or remove individual layers, on the canvas or in the layer picker. **Shift-click** also works, and **Shift-drag** selects everything inside a box. Each selected layer gets its own outline. Drag a selected layer or the space between selected layers to move them together. Choose **Commands → Export PNG** to export the selection as one image. Type **frame** to keep the selected layers together for later. Double-click a frame name to focus it and press **Enter** to export it. Use **download original layer** for the full-size model output or **download layers** for the original ZIP.

After a split, the image shows its layer count. Point at an object to see its outline, then drag it off the image to pull it out. The layers underneath show what was hidden behind it. Hold **Option** (**Alt** on Windows and Linux) while dragging to leave the object in place and drag a copy instead. Press **⌘Z** (**Ctrl+Z**) to put a pulled object back. Drag the background to move the whole image. Click the layer count to see every cutout. Choose one to select it even when another layer covers it, then copy it or drag it out from its outline.

Select a layer to show its controls beside it on the canvas. Drag any square corner or enter a **Width** or **Height** to resize proportionally. Use **Flip left/right** or **Flip top/bottom** to mirror the layer. Drag the round handle or enter a **Rotate** angle in degrees to turn it around its center. Hold **Shift** while rotating to snap to 15° increments, or press **Escape** to cancel a drag. **Export PNG** includes your transforms.

Drag empty space to pan, or hold **Space** and drag anywhere. A mouse wheel zooms at the pointer. Trackpad scrolling pans in both directions, and pinching zooms. **⌘+** and **⌘−** (**Ctrl++** and **Ctrl+−**) zoom in and out, **⌘0** (**Ctrl+0**) goes to 100%, **Shift+1** fits everything and **Shift+2** fits the selection. On a touchscreen, drag empty space to pan, pinch to zoom, or press and hold empty space, then drag to select.

Press **/** or **⌘K** (**Ctrl+K**), or click **Commands**, for the full command list. **New canvas**, **open canvas**, and **new canvas from selection** manage separate projects. Each canvas saves automatically in this installation. Canvas documents live in `app/data/user/canvases/`, imported images in `app/data/input/canvas-assets/`, and generated layers in `app/data/output/ming/`.

The field under each image remembers its prompt, layer count (1–32), and resolution (512 or 1024). For example, type “Make three layers: the lamp, the table, and the background.” The count updates as you type and you can change it beside the prompt. Shift+Enter starts a new line. The 512 setting uses less memory. A description can include a target box in normalized 0–999 `[left, top, right, bottom]` coordinates. Output sizes follow Ming’s aspect-ratio presets. The layer ZIP excludes the leading full-image composite.

With the ComfyUI engine, a third setting chooses **Exact** or **Fast**. Fast uses ComfyUI’s built-in EasyCache to reuse the model output on sampling steps where it barely changes. The layers come out close to Exact but not identical, mostly at object edges. The setting is hidden when the MLX engine is running.

**Start** uses the platform default. When the ComfyUI weights are installed, **Start with CPU offload** also offers ComfyUI’s low-VRAM mode with CPU VAE decoding. **Cancel split** stops the selected job.

**Update** pulls launcher changes when an upstream Git remote exists and reinstalls the pinned runtime. **Reset runtime** removes the private engine code and Python environment. Install again to reuse the models and generated images.

## Backend

The installer fetches ComfyUI v0.47.0 into `app/engine` and installs dependencies into `app/env`. `app/models.json` pins the INT8 diffusion model, W4A8 Layer text encoder and BF16 VAE by revision and checksum. The browser and engine use the same loopback port. Model downloads are required once. Image processing then runs locally.

On supported Macs, **Update** adds the native MLX inference engine and **Start** uses it automatically. The private ComfyUI server handles the canvas, job queue, progress and exports. MLX streams the BF16 diffusion model and Q8 language model on Metal at 12 steps. Existing ComfyUI weights are retained when upgrading. Windows, Linux and older Macs use the original ComfyUI inference workflow. [MLX implementation](https://github.com/kikutadev/ming-layer-mlx/tree/77e76904a591753a3ff8ec884b3e4536d06cc5c9) · [MLX weights](https://huggingface.co/kikuta/Ming-Image-0.2-Design-Layer-MLX/tree/e54f4fdd2577c4ad52affe1e2e87e5bb7d405d2d)

On a 64 GB M1 Max, the MLX six-layer room split took 13 minutes 42 seconds from submission to the availability of six 576 × 416 RGBA PNGs. Each layer matched the MLX reference pixels at seed 42 and 12 steps. The highest sampled macOS physical footprint for the MLX worker was 1.64 GiB. System file caches and other processes also use unified memory. [Reference layers](https://github.com/kikutadev/ming-layer-mlx/tree/77e76904a591753a3ff8ec884b3e4536d06cc5c9/gallery/cases/interior-bbox)

With the ComfyUI inference workflow on a 64 GB M1 Max, the six-layer room example at the 512 setting produced six 576 × 416 RGBA PNGs in 31 minutes 21 seconds. The highest sampled Metal driver allocation was 15.2 GiB. A different poster uploaded with automatic separation and CPU offload produced two 512 × 512 layers in 15 minutes 16 seconds, with a sampled Metal peak of 16.7 GiB. Package resolution passed for x86-64 Windows and Linux with both CPU and CUDA 13.0 builds. The minimum discrete GPU memory required is still unmeasured.

On an NVIDIA GPU, the engine keeps the text encoder and diffusion model loaded between splits. ComfyUI releases them when system memory runs low. The first split after **Start** loads them. Apple, CPU and CPU-offload runs reload the models for each split instead.

On Windows with a 20 GB NVIDIA RTX A4500 and 28 GB of RAM, the installer chose the CUDA 13.2 build. The first six-layer room split at the 512 setting took 75 seconds. Later splits took 47 seconds, or 30 seconds with Fast. While idle with the models loaded, the server held about 19 GB of RAM. When the models were reloaded for every split, each 512 split took 73 seconds, or 56 with Fast. At 1024 that mode took 290 seconds, or 161 with Fast. At 512, Fast skipped 6 of 12 sampling steps. Its layers differed from Exact mainly at object edges, with a minimum PSNR of 34.6 dB over visible pixels. Exact produced the same pixels on every run, whether or not the models stayed loaded.

## Local API

Use the URL shown by **Open Studio** as the base URL. `POST /studio/jobs` takes multipart form data and returns a job ID. Choose a source using an `image` file, an `asset` ID from `POST /studio/assets`, `example=room-study`, or `source_job` with the ID of an earlier upload. Supply `layers` (1–32), `resolution` (512 or 1024), and optionally `seed` and `speed` (`exact`, the default, or `fast`). Send free-form instructions with `prompt`, or a legacy per-layer list with `plan`. `GET /studio/jobs/{id}` returns `queued`, `running`, `done`, `error` or `interrupted`. A completed response includes an ordered `images` list and a `zip` URL. `GET /studio/health` reports the inference device, server process memory and the accepted `speeds`. The MLX engine accepts only `exact`. The MLX worker runs in its own process, so its GPU allocation is reported as `null`.

### curl

```bash
curl -F example=room-study -F layers=6 -F resolution=512 -F seed=42 "$STUDIO_URL/studio/jobs"
curl "$STUDIO_URL/studio/jobs/$JOB_ID"
curl -o layers.zip "$STUDIO_URL/studio/jobs/$JOB_ID/layers.zip"
```

### Python

```python
import os
import time
import requests

base = os.environ["STUDIO_URL"].rstrip("/")
with open("design.png", "rb") as image:
    response = requests.post(base + "/studio/jobs", files={"image": image},
                             data={"layers": 3, "resolution": 512})
response.raise_for_status()
url = base + "/studio/jobs/" + response.json()["id"]
while True:
    response = requests.get(url)
    response.raise_for_status()
    job = response.json()
    if job["state"] == "done":
        archive = requests.get(base + job["zip"])
        archive.raise_for_status()
        with open("layers.zip", "wb") as output:
            output.write(archive.content)
        break
    if job["state"] in ("error", "interrupted"):
        raise RuntimeError(job["error"])
    time.sleep(2)
```

### Browser JavaScript

```javascript
const form = new FormData()
form.set("example", "room-study")
form.set("layers", "6")
form.set("resolution", "512")
form.set("seed", "42")
const queued = await fetch("/studio/jobs", { method: "POST", body: form })
if (!queued.ok) throw new Error(await queued.text())
const { id } = await queued.json()
const status = await fetch("/studio/jobs/" + id)
console.log(await status.json())
```

## Sources

LayerGen’s original launcher, app code and icon use the [MIT License](LICENSE).

The sample image, sample plan and resolution presets come from the Ming project and its MIT license is in `app/licenses/Ming-MIT.txt`. [Ming reference implementation](https://github.com/inclusionAI/Ming-Image/tree/041945f5c36d20cbf0fc6debc0a810a747e19644)

The studio’s prepared room layers were generated with the bundled workflow. Sean Oulashin’s shoreline photograph is bundled under the Unsplash License. [Seashore during golden hour](https://unsplash.com/photos/seashore-during-golden-hour-KMn4VEeEPR8) · [Unsplash License](https://unsplash.com/license)

The computation graph adapts Kijai’s published layer workflow to the exact 0.2 weights and exports only the requested layers. [Kijai’s sample workflow](https://huggingface.co/Comfy-Org/Ming-Image/discussions/1#6ab52d3c2be0f956acc38af2) · [Comfy-Org model release](https://huggingface.co/Comfy-Org/Ming-Image/tree/82a2cc98f20a923cd9c1c154112cb5a9c9a21a66)

The locally installed engine retains its upstream GPL license. The bundled DM Sans font retains its SIL Open Font License in `app/licenses/DM-Sans-OFL.txt`. [ComfyUI release](https://github.com/Comfy-Org/ComfyUI/releases/tag/v0.47.0) · [DM Sans](https://github.com/google/fonts/tree/main/ofl/dmsans)
