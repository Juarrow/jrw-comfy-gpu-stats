# JRW GPU Stats

A lightweight, zero-dependencies hardware monitoring overlay that fits into your ComfyUI workspace without taking over your toolbar.

![JRW GPU Stats overlay showing CPU, RAM and RTX 5090 Laptop GPU readings on the ComfyUI canvas](docs/screenshots/overlay.png)

![JRW GPU Stats in a single row showing CPU, RAM, GPU temperature, core usage, VRAM and power](docs/screenshots/overlay-wide.png)

## Features

- **Live readings** — See CPU and RAM usage, GPU load, VRAM, temperature and power at a glance.
- **Zero additional dependencies** — No extra packages, bundled binaries or workflow nodes.
- **Adaptive layout** — Drag and resize the overlay from a compact vertical panel to a single row. Your browser remembers its size and position.
- **Customizable appearance** — Follow ComfyUI’s theme or choose the original dark palette. High density and transparency work with either theme.
- **Primary GPU detection** — Monitor the GPU ComfyUI selected, even when multiple cards are installed.
- **On-demand monitoring** — Polling stops when you hide the overlay or switch browser tabs.
- **Read-only** — The overlay never unloads models, clears caches or changes hardware settings.
- **GPU support** — NVIDIA CUDA/NVML and experimental AMD ROCm/HIP. Missing readings show a dash. The overlay stays off on unsupported systems.

## Install

Run from `ComfyUI/custom_nodes/`, then restart ComfyUI and reload the page.

```sh
git clone https://github.com/Juarrow/jrw-comfy-gpu-stats.git jrw-gpu-stats
```

## Controls

Drag the header to move or either edge to resize. In **Settings → JRW GPU Stats → Monitor**, choose **ComfyUI** (follows the active theme by default) or **jrw** (original dark colors). **Transparent background** works with either theme and defaults to off.

**Keep behind UI panels** is on by default so the console and sidebars can cover the overlay. Turn it off to float above them. The same settings control visibility, **High density** (on by default) and the refresh interval (1–10 seconds, default 3).

<a href="docs/screenshots/settings.png">
  <img src="docs/screenshots/settings.png" width="640" alt="JRW GPU Stats settings with a 3-second refresh interval, the jrw theme, High density and Keep behind UI panels enabled">
</a>
