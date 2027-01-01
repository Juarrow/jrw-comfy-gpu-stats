# JRW GPU Stats

ComfyUI overlay for CPU, RAM, GPU load, VRAM, temperature and power. No extra dependencies.

Supports NVIDIA CUDA/NVML and AMD ROCm/HIP (experimental). Unavailable readings show a dash. The overlay stays off on unsupported systems.

## Install

Run from `ComfyUI/custom_nodes/`, then restart ComfyUI and reload the page.

```sh
git clone https://github.com/Juarrow/jrw-comfy-gpu-stats.git jrw-gpu-stats
```

## Controls

Drag the header to move or either edge to resize. In **Settings → JRW GPU Stats → Monitor**, choose **ComfyUI** (follows the active theme by default) or **jrw** (original dark colors). **Transparent background** works with either theme and defaults to off.

The same settings control visibility, **High density** (on by default) and the refresh interval (1–10 seconds, default 3).
