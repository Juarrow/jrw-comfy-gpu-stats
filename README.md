# JRW GPU Stats

A lightweight, zero-dependencies hardware monitoring overlay that fits into your ComfyUI workspace without taking over your toolbar.

![JRW GPU Stats overlay showing CPU, RAM and RTX 5090 Laptop GPU readings on the ComfyUI canvas](docs/screenshots/overlay.png)

![JRW GPU Stats in a single row showing CPU, RAM, GPU temperature, core usage, VRAM and power](docs/screenshots/overlay-wide.png)

## Features

- **Live readings** — See CPU and RAM usage, GPU load, VRAM, temperature and power at a glance.
- **Zero additional dependencies** — No extra packages, bundled binaries or workflow nodes.
- **Adaptive layout** — Drag and resize the overlay from a compact vertical panel to a single row. Your browser remembers its size and position.
- **Customizable appearance** — Follow ComfyUI’s theme or choose the original dark palette. High density and transparency work with either theme.
- **GPU selection** — Follow ComfyUI’s primary GPU or choose a specific GPU to monitor.
- **Memory and load history** — Track peak VRAM, switch between used and free VRAM, and display 60-second GPU core and VRAM graphs.
- **Configurable alerts** — Highlight high temperature, RAM and VRAM readings with color and optional symbols.
- **On-demand monitoring** — Polling stops when you hide the overlay or switch browser tabs.
- **Read-only** — The overlay never unloads models, clears caches or changes hardware settings.
- **GPU support** — NVIDIA CUDA/NVML and experimental AMD ROCm/HIP. Missing readings show a dash. The overlay stays off on unsupported systems.

## Install

Run from `ComfyUI/custom_nodes/`, then restart ComfyUI and reload the page.

```sh
git clone https://github.com/Juarrow/jrw-comfy-gpu-stats.git jrw-gpu-stats
```

## Controls

Drag the header to move or either edge to resize up to the width of the window. As the overlay widens, the peak VRAM controls and then the history graphs move onto the same line as the readings.

Double-click the header to reset the position and width. **Lock position and size** disables dragging, resizing and double-click reset. The **JRW GPU Stats — Reset position and size** command still works while locked.

Open **Settings → JRW GPU Stats** to customize the overlay.

### Monitor

- **GPU to monitor** defaults to **Automatic (follow ComfyUI)**. Pick a GPU by name to monitor it independently of the workflow. Identical models have a GPU number beside the name. The list refreshes when you reload the page. If a saved GPU is unavailable, choose Automatic or another GPU.
- **Refresh interval** ranges from 1 to 10 seconds and defaults to 3. After a connection failure, the overlay backs off between retries up to 30 seconds.
- **Theme** follows ComfyUI by default. Choose **jrw** for the original dark palette. **Background opacity** leaves the readings opaque. **Transparent background** overrides the slider and hides the border and shadow.
- **Keep behind UI panels** and **High density** are on by default. Turn off the first to float above sidebars and the console.

### Metrics

Choose which readings to show. **Show free VRAM** changes the GiB readout. The bar, percentage, graph and alerts always show usage. The monitor uses the driver’s free counter when available and otherwise subtracts used memory from total memory.

**Show peak VRAM** displays the highest usage observed for each GPU in this tab since page load or reset. Click **Reset** beside the peak or use **JRW GPU Stats — Reset peak VRAM**. The next valid sample starts a new peak. Brief spikes between polls or while the tab is hidden can be missed.

**Show 60-second GPU graphs** plots visible Core and VRAM readings from 0 to 100%. The newest reading is on the right. Switching GPUs clears the graph. Graphs and the peak readout are off by default and use the existing polls.

![Optional graphs and peak VRAM with simulated readings](docs/screenshots/overlay-history.png)

### Alerts

| Setting | Warning (amber) | Critical (red) |
|---|---:|---:|
| GPU temperature under **Monitor** | 75°C | 85°C |
| RAM usage under **Alerts** | 85% | 95% |
| VRAM usage under **Alerts** | 85% | 95% |

These are adjustable display thresholds. Changing one slider past the other moves its partner to keep warning below critical. To avoid flicker, a reading must fall two degrees or two percentage points below a threshold to clear that level. Enable **Show warning symbols** for ▲ and ! alongside the colors.

## Development

Run `python -B -m unittest discover -s tests` for the backend tests. They use standard-library mocks and require no ComfyUI installation or GPU. The optional browser tests use Node and Playwright with a simulated ComfyUI page. Run `node tests/overlay.cjs` with an existing Playwright setup. Set `BROWSER_CHANNEL=msedge` to use an installed Edge browser.
