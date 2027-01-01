"""Run with python -m unittest discover -s tests. No ComfyUI or GPU required."""

import asyncio
import importlib.util
import pathlib
import sys
import unittest
from types import SimpleNamespace as NS
from unittest.mock import Mock, patch

ROOT = pathlib.Path(__file__).resolve().parents[1]
UUID = "12345678-9abc-4def-abc0-123456789abc"
PROPS = NS(name="NVIDIA GeForce RTX 5090 Laptop GPU", uuid=UUID, pci_domain_id=0, pci_bus_id=5, pci_device_id=0)
nv_spec = importlib.util.spec_from_file_location("jrw_test.nvml", ROOT / "nvml.py")
nv = importlib.util.module_from_spec(nv_spec)
nv_spec.loader.exec_module(nv)


def assign(pointer, number):
    pointer._obj.value = number
    return 0


def load(device="cuda", cuda="test", hip=None, available=True, driver_error=None,
         match=True, properties_error=None):
    routes = {}

    def register(path):
        def decorate(handler):
            routes[path] = handler
            return handler
        return decorate

    lib = Mock()
    lib.nvmlInit_v2.return_value = 0
    lib.nvmlDeviceGetHandleByUUID.side_effect = lambda uid, p: assign(p, 84) if match else 6
    properties = Mock(return_value=PROPS, side_effect=properties_error)
    modules = {
        "jrw_test.nvml": nv,
        "aiohttp": NS(web=NS(json_response=lambda data, **kw: (data, kw))),
        "psutil": NS(cpu_percent=Mock(return_value=4.5),
                     virtual_memory=lambda: NS(total=1024, available=312)),
        "comfy": NS(model_management=NS(get_torch_device=Mock(return_value=NS(type=device, index=2)))),
        "server": NS(PromptServer=NS(instance=NS(routes=NS(get=register)))),
        "torch": NS(version=NS(cuda=cuda, hip=hip),
                    cuda=NS(is_available=lambda: available, get_device_properties=properties)),
    }
    spec = importlib.util.spec_from_file_location("jrw_test", ROOT / "__init__.py")
    package = importlib.util.module_from_spec(spec)
    with patch.dict(sys.modules, {**modules, spec.name: package}), \
            patch.object(nv, "_load", return_value=lib, side_effect=driver_error) as probe:
        spec.loader.exec_module(package)
    return NS(package=package, routes=routes, properties=properties, probe=probe, lib=lib)


startup = load()
plugin = startup.package
monitor = plugin.monitor


class Startup(unittest.TestCase):
    def assert_disabled(self, result):
        self.assertEqual(result.package.NODE_CLASS_MAPPINGS, {})
        self.assertFalse(hasattr(result.package, "WEB_DIRECTORY"))
        self.assertFalse(hasattr(result.package, "_monitor"))
        self.assertEqual(result.routes, {})

    def test_non_nvidia_devices_skip_nvml_and_settings(self):
        for device in ("cpu", "xpu", "mps", "privateuseone", "hip"):
            with self.subTest(device=device):
                result = load(device=device)
                self.assert_disabled(result)
                result.properties.assert_not_called()
                result.probe.assert_not_called()

    def test_rocm_and_unavailable_cuda(self):
        for options in (dict(cuda=None, hip="6"), dict(hip="6"), dict(available=False)):
            with self.subTest(options=options):
                result = load(**options)
                self.assert_disabled(result)
                result.probe.assert_not_called()

    def test_failed_probe_does_not_break_import(self):
        self.assert_disabled(load(driver_error=OSError("NVML unavailable")))
        self.assert_disabled(load(properties_error=RuntimeError("CUDA unavailable")))

    def test_wrong_gpu_disables_overlay_and_closes_probe(self):
        result = load(match=False)
        self.assert_disabled(result)
        result.lib.nvmlShutdown.assert_called_once_with()

    def test_primary_gpu_matches_without_sampling(self):
        startup.properties.assert_called_once_with(2)
        startup.lib.nvmlShutdown.assert_called_once_with()
        startup.lib.nvmlDeviceGetUtilizationRates.assert_not_called()
        self.assertEqual(plugin.WEB_DIRECTORY, "./web")


class Driver(unittest.TestCase):
    def setUp(self):
        self.lib = Mock()
        self.lib.nvmlInit_v2.return_value = 0
        self.lib.nvmlDeviceGetHandleByUUID.side_effect = lambda uid, p: assign(p, 84)
        with patch.object(nv, "_load", return_value=self.lib):
            self.driver = nv.Nvml()
        self.addCleanup(self.driver.close)

    def test_device_uuid_has_priority_over_ordinal_and_pci(self):
        self.assertEqual(self.driver._find(PROPS).value, 84)
        self.assertEqual(self.lib.nvmlDeviceGetHandleByUUID.call_args.args[0],
                         ("GPU-" + UUID).encode())
        self.lib.nvmlDeviceGetHandleByIndex_v2.assert_not_called()

    def test_uuid_lookup_failure_never_falls_back_to_another_card(self):
        self.lib.nvmlDeviceGetHandleByUUID.side_effect = None
        self.lib.nvmlDeviceGetHandleByUUID.return_value = 6
        self.assertEqual(self.driver.read(PROPS), {})
        self.lib.nvmlDeviceGetCount_v2.assert_not_called()
        self.assertEqual(self.driver.read(NS(uuid="invalid")), {})

    def test_unique_pci_only(self):
        buses = [2, 5]

        def pci(dev, ptr):
            ptr._obj.bus = buses[dev.value - 1]
            return 0

        self.lib.nvmlDeviceGetCount_v2.side_effect = lambda p: assign(p, 2)
        self.lib.nvmlDeviceGetHandleByIndex_v2.side_effect = lambda i, p: assign(p, i + 1)
        self.lib.nvmlDeviceGetPciInfo_v3.side_effect = pci
        props = NS(pci_domain_id=0, pci_bus_id=5, pci_device_id=0)
        self.assertEqual(self.driver._find(props).value, 2)
        buses[0] = 5
        self.assertIsNone(self.driver._find(props))
        self.assertIsNone(self.driver._find(NS()))

    def test_independent_readings_and_units(self):
        def read(dev, ptr):
            self.assertEqual(dev.value, 84)
            obj = ptr._obj
            if isinstance(obj, nv.Memory):
                self.assertEqual(obj.version, 0x02000028)
                obj.used, obj.total = 7 << 30, 24 << 30
            elif isinstance(obj, nv.Temperature):
                self.assertEqual(obj.version, 0x0100000C)
                obj.value = 50
            elif isinstance(obj, nv.Utilization):
                obj.gpu = 100
            else:
                obj.value = 149250
            return 0

        for method in (self.lib.nvmlDeviceGetMemoryInfo_v2, self.lib.nvmlDeviceGetTemperatureV,
                       self.lib.nvmlDeviceGetPowerUsage, self.lib.nvmlDeviceGetUtilizationRates):
            method.side_effect = read
        expected = dict(load=100, temperature=50, used=7 << 30, total=24 << 30, watts=149.25)
        self.assertEqual(self.driver.read(PROPS), expected)
        self.lib.nvmlDeviceGetPowerUsage.side_effect = lambda *_: 3
        del expected["watts"]
        self.assertEqual(self.driver.read(PROPS), expected)

    def test_lifecycle(self):
        self.driver.close()
        self.driver.close()
        self.lib.nvmlShutdown.assert_called_once_with()
        self.lib.nvmlInit_v2.return_value = 9
        with patch.object(nv, "_load", return_value=self.lib), self.assertRaises(OSError):
            nv.Nvml()
        self.lib.nvmlShutdown.assert_called_once_with()


class Backend(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.properties = Mock(return_value=PROPS)
        self.sampler = monitor.Monitor(self.properties)
        self.addCleanup(self.sampler.close)
        monitor.psutil.cpu_percent.reset_mock()

    async def test_system_and_unavailable_gpu(self):
        with patch.object(monitor, "Nvml", side_effect=OSError):
            first = await self.sampler.snapshot(1)
            self.assertIsNone(first["cpu"])
            self.sampler._sampled_at -= 1
            second = await self.sampler.snapshot(1)
            self.assertEqual(second["cpu"], 4.5)
            self.assertEqual(second["ram"], {"total": 1024, "used": 712})
            self.assertEqual(second["gpu"]["name"], PROPS.name)
            self.assertIsNone(second["gpu"]["watts"])
            self.assertIsNone(second["gpu"]["load"])

    async def test_concurrent_tabs_and_device_change(self):
        with patch.object(monitor, "Nvml") as driver:
            driver.return_value.read.return_value = {"watts": 10}
            a, b = await asyncio.gather(self.sampler.snapshot(1), self.sampler.snapshot(1))
            self.assertEqual(a, b)
            self.assertEqual(a["gpu"]["watts"], 10)
            self.properties.assert_called_once_with(1)
            self.assertEqual(monitor.psutil.cpu_percent.call_count, 1)
            await self.sampler.snapshot(1)
            self.assertEqual(monitor.psutil.cpu_percent.call_count, 1)
            updated = await self.sampler.snapshot(0)
            self.assertEqual(updated["gpu"]["index"], 0)
            self.properties.assert_called_with(0)

    async def test_route_no_nodes_and_cpu_mode(self):
        self.assertEqual(list(startup.routes), ["/jrw-gpu-stats/stats"])
        self.assertEqual(plugin.NODE_CLASS_MAPPINGS, {})
        self.assertTrue((ROOT / plugin.WEB_DIRECTORY / "monitor.js").is_file())
        plugin.model_management.get_torch_device.return_value = NS(type="cpu")
        with patch.object(plugin, "_monitor", self.sampler):
            data, opts = await plugin.stats(None)
        self.assertIsNone(data["gpu"]["index"])
        self.assertIsNone(data["gpu"]["name"])
        self.properties.assert_not_called()
        self.assertEqual(opts["headers"]["Cache-Control"], "no-store")

    async def test_primary_comes_from_comfy(self):
        plugin.model_management.get_torch_device.return_value = NS(type="cuda", index=2)
        self.assertEqual(plugin._primary_index(), 2)


if __name__ == "__main__":
    unittest.main()
