# JRW GPU Stats

ComfyUI overlay for CPU, RAM, GPU load, VRAM, temperature and power. No extra dependencies.

![JRW GPU Stats overlay showing CPU, RAM and RTX 5090 Laptop GPU readings on the ComfyUI canvas](docs/screenshots/overlay.png)

![JRW GPU Stats in a single row showing CPU, RAM, GPU temperature, core usage, VRAM and power](docs/screenshots/overlay-wide.png)

Supports NVIDIA CUDA/NVML and AMD ROCm/HIP (experimental). Unavailable readings show a dash. The overlay stays off on unsupported systems.

## Install

Run from `ComfyUI/custom_nodes/`, then restart ComfyUI and reload the page.

```sh
git clone https://github.com/Juarrow/jrw-comfy-gpu-stats.git jrw-gpu-stats
```

## Controls

Drag the header to move or either edge to resize. In **Settings → JRW GPU Stats → Monitor**, choose **ComfyUI** (follows the active theme by default) or **jrw** (original dark colors). **Transparent background** works with either theme and defaults to off.

The same settings control visibility, **High density** (on by default) and the refresh interval (1–10 seconds, default 3).

<a href="docs/screenshots/settings.png">
  <img src="docs/screenshots/settings.png" width="640" alt="JRW GPU Stats monitor settings with a 3-second refresh interval, high density enabled and the ComfyUI theme selected">
</a>
