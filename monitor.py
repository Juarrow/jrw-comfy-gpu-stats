"""One on-demand sampler shared by all browser tabs."""

import asyncio
import logging
import time
from concurrent.futures import ThreadPoolExecutor

import psutil

from .nvml import Nvml

log = logging.getLogger(__name__)


class Monitor:
    def __init__(self, device_properties, driver_factory=None):
        self._properties = device_properties
        self._driver_factory = driver_factory
        self._worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="jrw-stats")
        self._pending = None
        self._driver = None
        self._retry_at = {}
        self._system = {}
        self._samples = {}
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
        if age >= 0.45:
            # Share one CPU delta across tabs, even when they watch different GPUs.
            # The first delta after an idle period isn't a live reading.
            cpu = psutil.cpu_percent(interval=None)
            memory = getattr(psutil, "memory_physical", None) or psutil.virtual_memory
            ram = memory()
            self._system = {
                "cpu": cpu if age <= 15 else None,
                "ram": {"used": ram.total - ram.available, "total": ram.total},
            }
            self._sampled_at = now
            self._samples.clear()
        if index in self._samples:
            return self._samples[index]

        gpu = dict(index=index, name=None, load=None, used=None, total=None, temperature=None, watts=None)
        if index is not None:
            retry_at, last_name = self._retry_at.get(index, (0, None))
            if now < retry_at:
                gpu["name"] = last_name
            else:
                self._read_gpu(index, gpu, now)

        self._samples[index] = {**self._system, "gpu": gpu}
        return self._samples[index]

    def _read_gpu(self, index, gpu, now):
        try:
            properties = self._properties(index)
            name = getattr(properties, "name", None)
            gpu["name"] = name if isinstance(name, str) else None
            if self._driver is None:
                self._driver = (self._driver_factory or Nvml)()
            readings = self._driver.read(properties, index)
            if not readings:
                raise OSError("No GPU sensors available")
            gpu.update(readings)
            self._retry_at.pop(index, None)
        except Exception as error:
            # Keep only the model name during backoff, never stale readings.
            self._retry_at[index] = (now + 30, gpu["name"])
            log.debug("JRW GPU Stats: %s", error)
            self._close_driver()

    def _close_driver(self):
        if self._driver is not None:
            driver, self._driver = self._driver, None
            try:
                driver.close()
            except Exception:
                log.debug("JRW GPU Stats driver shutdown failed", exc_info=True)

    def close(self):
        self._worker.shutdown(wait=True)
        self._close_driver()
