"""Register the stats route and overlay only for a supported primary GPU."""

import asyncio
import atexit
import logging

import torch
from comfy import model_management

from . import nvml

NODE_CLASS_MAPPINGS = {}
__all__ = ["NODE_CLASS_MAPPINGS"]
log = logging.getLogger(__name__)


def _primary_index():
    # Resolve on the same thread as ComfyUI's /system_stats. The current
    # device is thread-local and could default to zero on the sampling worker.
    try:
        device = model_management.get_torch_device()
        # PyTorch normally calls HIP devices "cuda" as well.
        if device.type != "cuda" and not (device.type == "hip" and getattr(torch.version, "hip", None)):
            return None
        index = device.index if device.index is not None else torch.cuda.current_device()
        return index if type(index) is int and index >= 0 else None
    except Exception as error:
        log.debug("JRW GPU Stats device lookup failed: %s", error)
        return None


def _gpu_list():
    """List PyTorch-visible GPUs without changing devices or sampling sensors."""
    devices = []
    for index in range(torch.cuda.device_count()):
        try:
            name = torch.cuda.get_device_properties(index).name
        except Exception as error:
            log.debug("JRW GPU Stats could not identify GPU %s: %s", index, error)
            name = None
        devices.append({"index": index, "name": name.strip() if isinstance(name, str) else ""})
    return devices


def _select_driver():
    try:
        hip = bool(getattr(torch.version, "hip", None))
        cuda = bool(getattr(torch.version, "cuda", None))
        if hip == cuda:  # Neither runtime, or a conflicting build.
            return None
        index = _primary_index()
        if index is None or not torch.cuda.is_available():
            return None
        props = torch.cuda.get_device_properties(index)
        if hip:
            from .amd import Amd

            return Amd if Amd.supports_device(props) else None
        return nvml.Nvml if nvml.supports_device(props) else None
    except Exception as error:
        # An optional hardware probe must never prevent ComfyUI from loading.
        log.debug("JRW GPU Stats startup probe failed: %s", error, exc_info=True)
        return None


_driver = _select_driver()
if _driver is not None:
    from aiohttp import web
    from server import PromptServer

    from .monitor import Monitor

    WEB_DIRECTORY = "./web"
    __all__.append("WEB_DIRECTORY")
    _monitor = Monitor(torch.cuda.get_device_properties, _driver)
    atexit.register(_monitor.close)

    @PromptServer.instance.routes.get("/jrw-gpu-stats/devices")
    async def devices(request):
        data = await asyncio.to_thread(_gpu_list)
        return web.json_response(data, headers={"Cache-Control": "no-store"})

    @PromptServer.instance.routes.get("/jrw-gpu-stats/stats")
    async def stats(request):
        selection = request.query.get("gpu")
        if selection is None:
            index = _primary_index()
        else:
            # Only expose PyTorch-visible ordinals. Never switch ComfyUI's device.
            if not (selection.isascii() and selection.isdecimal() and len(selection) <= 5):
                raise web.HTTPBadRequest(text="Invalid GPU index")
            index = int(selection)
            if index >= torch.cuda.device_count():
                raise web.HTTPBadRequest(text="GPU is not visible to ComfyUI")
        data = await _monitor.snapshot(index)
        return web.json_response(data, headers={"Cache-Control": "no-store"})
else:
    # Without WEB_DIRECTORY ComfyUI never loads the settings or polling code.
    log.info("JRW GPU Stats disabled. No supported primary NVIDIA CUDA or AMD HIP device found.")
