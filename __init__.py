"""Register the stats route and overlay only for a supported primary GPU."""

import atexit
import logging

import torch
from comfy import model_management

from .nvml import supports_device

NODE_CLASS_MAPPINGS = {}
__all__ = ["NODE_CLASS_MAPPINGS"]
log = logging.getLogger(__name__)


def _primary_index():
    # Resolve on the same thread as ComfyUI's /system_stats. CUDA's current
    # device is thread-local and could default to zero on the sampling worker.
    try:
        device = model_management.get_torch_device()
        # ROCm also exposes devices as "cuda" through PyTorch.
        if device.type == "cuda" and torch.version.cuda and not getattr(torch.version, "hip", None):
            return device.index if device.index is not None else torch.cuda.current_device()
    except (RuntimeError, OSError, AssertionError, AttributeError) as error:
        log.debug("JRW GPU Stats device lookup failed: %s", error)
    return None


def _supported():
    try:
        index = _primary_index()
        if index is None or not torch.cuda.is_available():
            return False
        return supports_device(torch.cuda.get_device_properties(index))
    except Exception as error:
        # An optional hardware probe must never prevent ComfyUI from loading.
        log.debug("JRW GPU Stats startup probe failed: %s", error, exc_info=True)
        return False


if _supported():
    from aiohttp import web
    from server import PromptServer

    from .monitor import Monitor

    WEB_DIRECTORY = "./web"
    __all__.append("WEB_DIRECTORY")
    _monitor = Monitor(torch.cuda.get_device_properties)
    atexit.register(_monitor.close)

    @PromptServer.instance.routes.get("/jrw-gpu-stats/stats")
    async def stats(request):
        data = await _monitor.snapshot(_primary_index())
        return web.json_response(data, headers={"Cache-Control": "no-store"})
else:
    # Without WEB_DIRECTORY ComfyUI never loads the settings or polling code.
    log.info("JRW GPU Stats disabled. No primary NVIDIA CUDA device matched through NVML.")
