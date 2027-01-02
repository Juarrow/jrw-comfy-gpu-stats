// Run with Node and an existing Playwright installation. No ComfyUI server needed.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

async function run(browser) {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/*", route => {
        const name = new URL(route.request().url()).pathname;
        if (name === "/") return route.fulfill({ contentType: "text/html",
            body: '<body style="background:#13151a"><main><canvas id="graph-canvas"></canvas></main></body>' });
        if (name === "/scripts/app.js") return route.fulfill({
            contentType: "text/javascript", body: "export const app = window.app;",
        });
        if (["/web/monitor.css", "/web/monitor.js"].includes(name)) {
            return route.fulfill({ path: path.join(__dirname, "..", name) });
        }
        return route.abort();
    });
    await page.goto("http://overlay.test/");
    await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
    await page.clock.pauseAt(new Date("2026-01-01T00:00:01Z"));
    await page.evaluate(async () => {
        const GiB = 2 ** 30;
        const values = new Map();
        window.calls = [];
        window.gpu = { index: 0, name: "NVIDIA GeForce RTX 5090 Laptop GPU", temperature: 75,
            used: 21 * GiB, free: 2 * GiB, total: 24 * GiB, load: 100, watts: 148 };
        window.change = (key, value) => {
            const item = extension.settings.find(s => s.id.endsWith("." + key));
            values.set(item.id, value);
            item.onChange(value);
        };
        window.app = {
            registerExtension: ext => { window.extension = ext; },
            extensionManager: { setting: {
                get: id => values.get(id),
                set: (id, value) => change(id.split(".").pop(), value),
            } },
            api: { fetchApi: async url => {
                calls.push(url);
                if (url === "/jrw-gpu-stats/devices") {
                    return { ok: true, json: async () => [
                        { index: 0, name: gpu.name },
                        { index: 1, name: "NVIDIA RTX 4090" },
                        { index: 2, name: "NVIDIA RTX 4090" },
                        { index: 3, name: "" },
                    ] };
                }
                if (window.failure) return { ok: false, status: window.failure };
                const data = { cpu: 11, ram: { used: 61 * GiB, total: 64 * GiB }, gpu: { ...gpu } };
                return { ok: true, json: async () => data };
            } },
        };
        await import("/web/monitor.js");
        await extension.setup();
        window.host = document.querySelector("#jrw-gpu-stats");
        window.el = selector => host.shadowRoot.querySelector(selector);
    });
    await page.waitForFunction(() => host.style.visibility === "visible", null, { polling: 50, timeout: 5000 });
    const read = selector => page.evaluate(s => el(s).textContent, selector);
    const level = id => page.evaluate(id => el(id).dataset.level, id);
    const update = async (data = {}, ms = 3000) => {
        await page.evaluate(data => Object.assign(gpu, data), data);
        await page.clock.runFor(ms);
    };
    const set = values => page.evaluate(values => {
        for (const [k, v] of Object.entries(values)) change(k, v);
    }, values);
    assert.deepEqual(await page.evaluate(() => calls), ["/jrw-gpu-stats/stats", "/jrw-gpu-stats/devices"]);
    const picker = await page.evaluate(() => {
        const item = extension.settings.find(s => s.id.endsWith(".GpuIndex"));
        return { type: item.type, defaultValue: item.defaultValue, choices: item.options(9) };
    });
    assert.equal(picker.type, "combo");
    assert.equal(picker.defaultValue, -1);
    assert.deepEqual(picker.choices, [
        { text: "Automatic (follow ComfyUI)", value: -1 },
        { text: "NVIDIA GeForce RTX 5090 Laptop GPU", value: 0 },
        { text: "NVIDIA RTX 4090 (GPU 1)", value: 1 },
        { text: "NVIDIA RTX 4090 (GPU 2)", value: 2 },
        { text: "GPU 3", value: 3 },
        { text: "GPU 9 (unavailable)", value: 9 },
    ]);
    assert.equal(await level("#temp"), "warning");
    assert.equal(await level("#vram"), "warning");
    assert.equal(await level("#ram"), "critical");
    assert.equal(await page.evaluate(() => el("#extras").hidden), true);
    await set({ ShowPeak: true, History: true, Indicators: true, FreeVram: true, Theme: "jrw" });
    assert.equal(await read("#vram .detail"), "2.0 GiB free");
    assert.equal(await read("#peak-value"), "21.0 GiB");
    await update({ temperature: 74, used: 17 * 2 ** 30 });
    assert.equal(await level("#temp"), "warning");
    await update({ temperature: 73, load: 50 });
    assert.equal(await level("#temp"), undefined);
    assert.equal(await read("#peak-value"), "21.0 GiB");
    assert.match(await page.evaluate(() => el("#load-graph path").getAttribute("d")), /L/);
    await page.evaluate(() => el("#peak button").click());
    assert.equal(await read("#peak-value"), "—");
    await update({ temperature: 85 });
    assert.equal(await read("#peak-value"), "17.0 GiB");
    assert.equal(await level("#temp"), "critical");
    await set({ WarningTemperature: 90 });
    assert.equal(await page.evaluate(() => app.extensionManager.setting.get(
        "JRW GPU Stats.Monitor.CriticalTemperature")), 91);
    await set({ CriticalTemperature: 80 });
    assert.equal(await page.evaluate(() => app.extensionManager.setting.get(
        "JRW GPU Stats.Monitor.WarningTemperature")), 79);
    await update({ temperature: null });
    assert.equal(await level("#temp"), undefined);

    await page.evaluate(() => { gpu.index = 1; gpu.used = 5 * 2 ** 30; });
    await set({ GpuIndex: picker.choices[2].value });
    assert.match(await page.evaluate(() => calls.at(-1)), /stats\?gpu=1$/);
    assert.equal(await read("#peak-value"), "5.0 GiB");
    assert.doesNotMatch(await page.evaluate(() => el("#load-graph path").getAttribute("d")), /L/);
    await page.evaluate(() => { gpu.index = 0; });
    await set({ GpuIndex: picker.choices[0].value });
    assert.equal(await page.evaluate(() => calls.at(-1)), "/jrw-gpu-stats/stats");
    assert.equal(await read("#peak-value"), "17.0 GiB");
    await set({ ShowCpu: false, ShowRam: false, ShowPower: false, Locked: true, Opacity: 50 });
    assert.equal(await page.evaluate(() => el("#system").hidden && el("#power").hidden), true);
    assert.equal(await page.evaluate(() => getComputedStyle(el(".grip")).display), "none");
    assert.equal(await page.evaluate(() => host.style.getPropertyValue("--opacity")), "50%");
    await set({ ShowCpu: true, ShowRam: true, ShowPower: true, Locked: false, Opacity: 100 });
    await page.evaluate(() => {
        document.querySelector("main").outerHTML = '<div id="new"><canvas id="graph-canvas"></canvas></div>';
        window.failure = 503;
    });
    await update();
    assert.equal(await page.evaluate(() => host.parentElement.id), "new");
    assert.equal(await read("#model"), "Reconnecting…");
    const count = await page.evaluate(() => calls.length);
    await update({}, 5999);
    assert.equal(await page.evaluate(() => calls.length), count);
    await update({}, 1);
    assert.equal(await page.evaluate(() => calls.length), count + 1);
    await page.evaluate(() => { window.failure = 0; });
    await update({ temperature: 87, used: 23 * 2 ** 30, free: 1 * 2 ** 30 }, 12000);
    assert.equal(await read("#temp"), "87°C");
    await set({ FreeVram: false, WarningTemperature: 75, CriticalTemperature: 85 });
    const memorySamples = [7, 9, 12, 14, 14, 15, 17, 18, 19, 20, 20, 19, 18, 18, 19, 20, 21, 21, 21, 22, 22];
    const loadSamples = [12, 28, 73, 92, 82, 98, 96, 95, 78, 40, 32, 71, 87, 90, 99, 80, 95, 99, 97, 90, 97];
    for (let i = 0; i < 21; i++) {
        await update({ used: memorySamples[i] * 2 ** 30, load: loadSamples[i], temperature: 76 });
    }
    const graph = await page.evaluate(() => el("#load-graph path").getAttribute("d"));
    assert.equal(graph.split("L").length, 21);
    assert.equal(await level("#vram"), "warning");
    assert.match(await page.evaluate(() => getComputedStyle(el("#vram .value"), "::before").content), /▲/);
    for (const width of [232, 426, 458, 676, 704, 860, 920, 1050, 1360]) {
        await page.setViewportSize({ width, height: 800 });
        await page.evaluate(width => {
            const edge = el(".right");
            if (width > host.offsetWidth) {
                // Simulate dragging the right edge to the viewport boundary.
                host.style.left = "0px";
                Object.defineProperty(edge, "hasPointerCapture", { configurable: true, value: () => true });
                edge.dispatchEvent(new PointerEvent("pointermove", { clientX: width }));
                delete edge.hasPointerCapture;
            }
            window.dispatchEvent(new Event("resize"));
        }, width);
        assert.equal(await page.evaluate(() => host.offsetWidth), width);
        const layout = await page.evaluate(() => {
            const rect = selector => el(selector).getBoundingClientRect();
            const center = selector => rect(selector).top + rect(selector).height / 2;
            return {
                gap: rect("#peak-value").left - rect("#peak .label").right,
                resetGap: rect("#peak button").left - rect("#peak-value").right,
                peakInline: Math.abs(center("#peak") - center("#power")) < 1,
                graphsInline: Math.abs(center("#graphs") - center("#power")) < 1,
            };
        });
        assert.ok(layout.gap >= 0 && layout.gap <= 10 && layout.resetGap <= 10);
        assert.equal(layout.peakInline, width >= 1050);
        assert.equal(layout.graphsInline, width >= 1360);
        if (process.env.OVERLAY_PREVIEWS) {
            await page.locator("#jrw-gpu-stats").screenshot({
                path: path.join(process.env.OVERLAY_PREVIEWS, width + ".png"), timeout: 3000,
            });
        }
        const clipped = await page.evaluate(() => [...host.shadowRoot.querySelectorAll(".row,.panel,.detail")]
            .filter(n => n.scrollWidth > n.clientWidth + 1).map(n => n.id || n.className));
        assert.deepEqual(clipped, [], "Clipped at " + width + "px: " + clipped);
    }
    // Resize the same configuration as the compact overlay with peak VRAM enabled.
    await set({ History: false, FreeVram: true, Indicators: false });
    await update({ temperature: 63, load: 99, watts: 149, used: 12.6 * 2 ** 30, free: 11.3 * 2 ** 30 });
    const overlay = page.locator("#jrw-gpu-stats");
    const resize = async width => {
        const bounds = await overlay.boundingBox();
        const y = bounds.y + bounds.height / 2;
        await page.mouse.move(bounds.x + bounds.width - 4, y);
        await page.mouse.down();
        await page.mouse.move(bounds.x + width, y, { steps: 6 });
        await page.mouse.up();
        assert.equal(await page.evaluate(() => host.offsetWidth), width);
        assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("jrw-gpu-stats.position")).width), width);
    };
    for (const width of [676, 920, 1100]) {
        await resize(width);
        if (process.env.OVERLAY_PREVIEWS) {
            await overlay.screenshot({ path: path.join(process.env.OVERLAY_PREVIEWS, "peak-" + width + ".png") });
        }
    }
    assert.ok(await page.evaluate(() => host.offsetHeight < 26));
    const reset = await page.locator("#peak button").boundingBox();
    await page.mouse.click(reset.x + reset.width / 2, reset.y + reset.height / 2);
    assert.equal(await read("#peak-value"), "—");
    await set({ HighDensity: false });
    assert.ok(await page.evaluate(() => host.offsetHeight < 36 && el(".panel").scrollWidth <= el(".panel").clientWidth));
    await page.evaluate(() => extension.commands.find(c => c.id.endsWith("ResetPosition")).function());
    assert.equal(await page.evaluate(() => host.offsetWidth), 458);
    await set({ HighDensity: false, TransparentBackground: true, ShowTemp: false, History: false });
    assert.equal(await page.evaluate(() => el("#graphs").hidden && el("#temp").hidden
        && host.hasAttribute("data-transparent") && !host.hasAttribute("data-dense")), true);
    await page.evaluate(() => {
        Object.defineProperty(document, "hidden", { configurable: true, value: true });
        document.dispatchEvent(new Event("visibilitychange"));
    });
    const paused = await page.evaluate(() => calls.length);
    await update({}, 30000);
    assert.equal(await page.evaluate(() => calls.length), paused);
    await page.evaluate(() => {
        delete document.hidden;
        document.dispatchEvent(new Event("visibilitychange"));
    });
    assert.equal(await page.evaluate(() => calls.length), paused + 1);
    await page.evaluate(() => { window.failure = 400; });
    await set({ GpuIndex: 9 });
    assert.equal(await read("#model"), "GPU unavailable");
    await set({ Enabled: false });
    const stopped = await page.evaluate(() => calls.length);
    await update({}, 60000);
    assert.equal(await page.evaluate(() => calls.length), stopped);
    assert.equal(await page.evaluate(() => calls.filter(url => url.endsWith("/devices")).length), 1);
    assert.deepEqual(errors, []);
    console.log("Overlay checks passed");
}

(async () => {
    const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL });
    try { await run(browser); } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
