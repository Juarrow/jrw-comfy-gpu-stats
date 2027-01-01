"""AMD HIP telemetry. Use the existing PyTorch runtime and read-only Linux sysfs."""

import logging
import sys
import time
from pathlib import Path

import torch

log = logging.getLogger(__name__)
_PCI = Path("/sys/bus/pci/devices")


def _text(path):
    try:
        return path.read_text(encoding="ascii").strip()
    except (OSError, ValueError):
        return None


def _number(path, low, high):
    try:
        value = int(_text(path))
    except (TypeError, ValueError):
        return None
    return value if low <= value <= high else None


def _gpu_path(props):
    # HIP ordinals can be reordered or masked. Never use cardN or the first GPU.
    if not sys.platform.startswith("linux"):
        return None
    address = tuple(getattr(props, key, None) for key in
                    ("pci_domain_id", "pci_bus_id", "pci_device_id"))
    if not all(type(v) is int and 0 <= v <= limit
               for v, limit in zip(address, (0xffff, 0xff, 0x1f))):
        return None
    domain, bus, slot = address
    # PyTorch does not expose the PCI function. Exclude e.g. HDMI audio and
    # require one unambiguous AMD display controller or accelerator.
    matches = []
    for path in _PCI.glob(f"{domain:04x}:{bus:02x}:{slot:02x}.[0-7]"):
        vendor = _text(path / "vendor")
        kind = _text(path / "class")
        if not vendor or not kind:
            return None  # Cannot rule out a second GPU at this address.
        if vendor != "0x1002":
            continue
        if kind.startswith(("0x03", "0x12")):
            matches.append(path)
    return matches[0] if len(matches) == 1 else None


def _read_sysfs(path, result):
    load = _number(path / "gpu_busy_percent", 0, 100)
    if load is not None:
        result["load"] = load
    total = _number(path / "mem_info_vram_total", 1, 2**53 - 1)
    if total is not None:
        used = _number(path / "mem_info_vram_used", 0, total)
        if used is not None:
            result.update(used=used, total=total)

    for hw in (path / "hwmon").glob("hwmon*"):
        if _text(hw / "name") != "amdgpu":
            continue
        # hwmon exposes millidegrees Celsius and microwatts.
        temp = _number(hw / "temp1_input", -40000, 150000)
        if temp is not None:
            result["temperature"] = temp / 1000
        for field in ("power1_average", "power1_input"):
            power = _number(hw / field, 0, 2_000_000_000)
            if power is not None:
                result["watts"] = power / 1_000_000
                break
        break


class Amd:
    def __init__(self):
        self._retry_at = {}

    @staticmethod
    def supports_device(props):
        # Called only for a live HIP runtime. Do not query memory at import time.
        total = getattr(props, "total_memory", None)
        if type(total) is not int or total <= 0:
            return False
        return callable(getattr(torch.cuda, "mem_get_info", None)) or _gpu_path(props) is not None

    def read(self, props, index):
        result = {}
        try:
            path = _gpu_path(props)
            if path is not None:
                _read_sysfs(path, result)
        except Exception as error:
            # Keep any successful readings if sysfs disappears during a poll.
            log.debug("JRW GPU Stats AMD sensors unavailable: %s", error)

        # Windows and restricted containers may only expose HIP memory stats.
        # Query the explicit ComfyUI index, never the worker's default device.
        now = time.monotonic()
        memory = getattr(torch.cuda, "mem_get_info", None)
        if "total" not in result and callable(memory) and now >= self._retry_at.get(index, 0):
            try:
                free, total = memory(index)
                if (type(free) is not int or type(total) is not int or
                        not 0 <= free <= total or not 0 < total < 2**53):
                    raise ValueError("Invalid HIP memory counters")
                result.update(used=total - free, total=total)
                self._retry_at.pop(index, None)
            except Exception as error:
                self._retry_at[index] = now + 30
                log.debug("JRW GPU Stats HIP memory unavailable: %s", error)
        return result

    def close(self):
        self._retry_at.clear()
