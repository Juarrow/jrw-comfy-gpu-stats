"""Read the NVIDIA driver's NVML API for startup detection and sampling."""

import ctypes as C
import os
import sys
import uuid
from pathlib import Path

U32 = C.c_uint32
U64 = C.c_uint64
Device = C.c_void_p
Ptr = C.POINTER


# Layouts and version words follow NVIDIA's nvml.h (NVML_STRUCT_VERSION).
class Utilization(C.Structure):
    _fields_ = [("gpu", U32), ("memory", U32)]


class LegacyMemory(C.Structure):
    _fields_ = [("total", U64), ("free", U64), ("used", U64)]


class Memory(C.Structure):
    _fields_ = [("version", U32), ("total", U64), ("reserved", U64),
                ("free", U64), ("used", U64)]


class Temperature(C.Structure):
    _fields_ = [("version", U32), ("sensor", C.c_int), ("value", C.c_int)]


class PciInfo(C.Structure):
    _fields_ = [("legacy", C.c_char * 16), ("domain", U32), ("bus", U32),
                ("device", U32), ("device_id", U32), ("subsystem", U32),
                ("bus_id", C.c_char * 32)]


def _load():
    if sys.platform == "win32":
        paths = [Path(os.environ["SystemRoot"]) / "System32" / "nvml.dll"]
        program_files = os.environ.get("ProgramW6432") or os.environ.get("ProgramFiles")
        if program_files:
            paths.append(Path(program_files) / "NVIDIA Corporation" / "NVSMI" / "nvml.dll")
        for path in paths:
            if path.is_absolute() and path.is_file():
                return C.CDLL(str(path))
    elif sys.platform.startswith("linux"):
        return C.CDLL("libnvidia-ml.so.1")
    raise OSError("NVML unavailable")


def _bind(lib, name, *args):
    fn = getattr(lib, "nvml" + name, None)
    if fn is not None:
        fn.argtypes = args
        fn.restype = C.c_int
    return fn


def _ok(fn, *args):
    return fn is not None and fn(*args) == 0


def _gpu_uuid(value):
    """PyTorch exposes a CUuuid object whose string is a canonical UUID."""
    if value is None:
        return None
    raw = str(value).strip().removeprefix("GPU-")
    parsed = uuid.UUID(raw)
    return f"GPU-{parsed}".encode("ascii") if parsed.int else None


def supports_device(props):
    """Check device identity once without sampling or keeping a driver handle."""
    driver = Nvml()
    try:
        return bool(driver._find(props))
    finally:
        driver.close()


class Nvml:
    def __init__(self):
        if (C.sizeof(Utilization), C.sizeof(Memory), C.sizeof(Temperature),
                C.sizeof(PciInfo)) != (8, 40, 12, 68):
            raise OSError("Unsupported NVML ABI")
        lib = self.lib = _load()
        self._shutdown = _bind(lib, "Shutdown")
        self._uuid = _bind(lib, "DeviceGetHandleByUUID", C.c_char_p, Ptr(Device))
        self._count = _bind(lib, "DeviceGetCount_v2", Ptr(U32))
        self._handle = _bind(lib, "DeviceGetHandleByIndex_v2", U32, Ptr(Device))
        self._pci = _bind(lib, "DeviceGetPciInfo_v3", Device, Ptr(PciInfo))
        self._util = _bind(lib, "DeviceGetUtilizationRates", Device, Ptr(Utilization))
        self._memory = _bind(lib, "DeviceGetMemoryInfo_v2", Device, Ptr(Memory))
        self._legacy_memory = _bind(lib, "DeviceGetMemoryInfo", Device, Ptr(LegacyMemory))
        self._temp = _bind(lib, "DeviceGetTemperatureV", Device, Ptr(Temperature))
        self._legacy_temp = _bind(lib, "DeviceGetTemperature", Device, C.c_int, Ptr(U32))
        self._power = _bind(lib, "DeviceGetPowerUsage", Device, Ptr(U32))
        if self._shutdown is None or not _ok(_bind(lib, "Init_v2")):
            raise OSError("NVML initialization failed")

    def close(self):
        if self._shutdown is not None:
            self._shutdown()
            self._shutdown = None

    def _find(self, props):
        # A CUDA ordinal is local to this process. Never use it as an NVML index.
        try:
            identifier = _gpu_uuid(getattr(props, "uuid", None))
        except ValueError:
            return None
        if identifier:
            dev = Device()
            if _ok(self._uuid, identifier, C.byref(dev)):
                return dev
            return None

        address = tuple(getattr(props, k, None)
                        for k in ("pci_domain_id", "pci_bus_id", "pci_device_id"))
        count = U32()
        if None in address or not _ok(self._count, C.byref(count)):
            return None
        match = None
        for i in range(count.value):
            dev, pci = Device(), PciInfo()
            if not (_ok(self._handle, i, C.byref(dev)) and
                    _ok(self._pci, dev, C.byref(pci))):
                return None  # Cannot prove the address is unique.
            if address == (pci.domain, pci.bus, pci.device):
                if match is not None:
                    return None
                match = dev
        return match

    def read(self, props, index=None):
        # Only HIP memory queries use the PyTorch index. NVML needs physical identity.
        dev = self._find(props)
        if not dev:
            return {}
        result = {}
        util = Utilization()
        if _ok(self._util, dev, C.byref(util)) and util.gpu <= 100:
            result["load"] = util.gpu
        mem = Memory(version=(2 << 24) | C.sizeof(Memory))
        if not _ok(self._memory, dev, C.byref(mem)):
            mem = LegacyMemory()
            if not _ok(self._legacy_memory, dev, C.byref(mem)):
                mem = None
        if mem is not None and mem.total and mem.used <= mem.total:
            result.update(used=mem.used, total=mem.total)
            # v2 can report reserved memory separately from allocated memory.
            if mem.free <= mem.total:
                result["free"] = mem.free
        temp = Temperature(version=(1 << 24) | C.sizeof(Temperature), sensor=0)
        if _ok(self._temp, dev, C.byref(temp)):
            result["temperature"] = temp.value
        else:
            value = U32()
            if _ok(self._legacy_temp, dev, 0, C.byref(value)):
                result["temperature"] = value.value
        power = U32()
        if _ok(self._power, dev, C.byref(power)):
            result["watts"] = power.value / 1000
        return result
