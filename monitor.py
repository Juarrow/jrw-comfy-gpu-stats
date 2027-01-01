"""One on-demand sampler shared by all browser tabs."""

import asyncio
import logging
import time
from concurrent.futures import ThreadPoolExecutor

import psutil

from .nvml import Nvml

log = logging.getLogger(__name__)


class Monitor:
    def __init__(self, device_properties):
        self._properties = device_properties
        self._worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="jrw-stats")
        self._pending = None
        self._nvml = None
        self._retry_at = 0
        self._last = None
        self._sampled_at = None

    async def snapshot(self, index):
        # Deduplicate simultaneous polls. A disconnected tab must not cancel
        # another tab's request, or queue new work behind a slow driver.
        while True:
            if self._pending is None or self._pending.done():
                self._pending = asyncio.get_running_loop().run_in_executor(
                    self._worker, self._sample, index
                )
            sample = await asyncio.shield(self._pending)
            if sample["gpu"]["index"] == index:
                return sample

    def _sample(self, index):
        now = time.monotonic()
        age = now - self._sampled_at if self._sampled_at is not None else float("inf")
        if age < 0.45 and self._last["gpu"]["index"] == index:
            return self._last

        # psutil computes a delta per calling thread. Prime it again after idle.
        cpu = psutil.cpu_percent(interval=None)
        memory = getattr(psutil, "memory_physical", None) or psutil.virtual_memory
        ram = memory()
        gpu = dict(index=index, name=None, load=None, used=None, total=None, temperature=None, watts=None)
        if index is not None:
            try:
                properties = self._properties(index)
                gpu["name"] = getattr(properties, "name", None)
                if now >= self._retry_at:
                    if self._nvml is None:
                        self._nvml = Nvml()
                    gpu.update(self._nvml.read(properties))
            except (OSError, RuntimeError, ValueError, AttributeError) as error:
                # The driver may be unavailable even when CUDA can run a model.
                self._retry_at = now + 30
                log.debug("JRW GPU Stats: %s", error)

        self._last = {
            "cpu": cpu if age <= 15 else None,
            "ram": {"used": ram.total - ram.available, "total": ram.total},
            "gpu": gpu,
        }
        self._sampled_at = now
        return self._last

    def close(self):
        self._worker.shutdown(wait=True)
        if self._nvml is not None:
            self._nvml.close()
            self._nvml = None
