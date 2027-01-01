# JRW GPU Stats

A read-only ComfyUI overlay for CPU, RAM and the primary NVIDIA or AMD GPU. It displays GPU activity, VRAM, temperature and power when available. It registers no workflow nodes and adds no Python or JavaScript packages.

## Supported systems

At startup JRW GPU Stats checks the primary device selected by ComfyUI.

- **NVIDIA CUDA** requires a matching NVML device. In Docker or RunPod the container needs NVIDIA GPU access and the `utility` driver capability.
- **AMD ROCm/HIP** uses PyTorch's selected HIP device. On Linux, a unique PCI match allows read-only access to the AMDGPU driver's activity, VRAM, temperature and power counters under `/sys`. Some integrated GPUs report power for the entire chip, including the CPU.
- **AMD with limited sensor access** can still show the GPU model and HIP memory usage. This includes Windows HIP builds and containers without GPU sensor files. Activity, temperature and power show dashes when unavailable. No additional monitoring package is required.

On CPU, DirectML, Intel, Apple Silicon or a failed startup probe, the extension stays off. It registers no overlay, settings or stats route and does no polling. A saved “on” preference cannot override this check. Restart ComfyUI and reload the browser tab after changing devices or restoring driver access.

## Install

1. Extract the `jrw-gpu-stats` directory into `ComfyUI/custom_nodes/`. For an update, overwrite the existing files in that folder. Check that `ComfyUI/custom_nodes/jrw-gpu-stats/__init__.py` is directly inside it.
2. Restart the ComfyUI server and reload the browser tab. No workflow edits or package installs are required.
3. Open **Settings → JRW GPU Stats → Monitor**. Switch **Show JRW GPU Stats overlay** off to stop polling and hide the panel in this tab. Switch it on for an immediate reading. Choose **1–10 seconds** in whole steps with the slider or number field. The default is 1 second. Fractional entries and old settings round to the nearest whole second, with 0.5 becoming 1 and 1.5 becoming 2.

4. Turn on **High density** in the same settings to reduce spacing without changing font sizes. Power moves beside GPU core usage in the stacked and two-column layouts. The setting is off by default and takes effect immediately.

Drag the header to move the overlay or either side edge to resize it. The panel stacks on narrow screens, uses two columns at 452 px (426 px with High density), two horizontal rows at 704 px and a single row from 860 to 920 px. The browser remembers its position and width. Previously saved widths above 920 px are capped at 920 px. Hover over the header for the full GPU name.

To uninstall, remove this directory from `custom_nodes`, restart ComfyUI and reload the page.

## Reading the panel

- CPU and RAM reflect the server's view of the system, including other processes. In a container this can include host resources beyond the container quota. RAM in use is total minus available. Memory values use binary units (GiB).
- The GPU label shows ComfyUI's device index and the model name when available. Physical sensor readings use a UUID or unique PCI match. When AMD driver memory counters are missing, the overlay uses total minus free memory from the selected HIP device. Memory accounting can differ between the driver and HIP.
- A dash means no valid reading. A missing sensor leaves other readings active. If the connection drops, the panel clears old values and retries. Hidden tabs stop polling.
