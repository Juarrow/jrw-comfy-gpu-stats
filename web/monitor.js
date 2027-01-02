import { app } from "../../scripts/app.js";

const ID = "jrw-gpu-stats";
const POSITION = ID + ".position";
const GRIP_HINT = "Drag to move · Drag either edge to resize · Double-click to reset";
const dash = "—";
const config = {};
const settings = [];
let panel, refresh;
let devices = [];

async function loadDevices() {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2500);
    try {
        const res = await app.api.fetchApi("/jrw-gpu-stats/devices", {
            signal: controller.signal, cache: "no-store", skipStatusRetry: true,
        });
        if (!res.ok) return;
        const list = await res.json();
        if (Array.isArray(list)) {
            devices = list.filter(d => Number.isInteger(d?.index) && d.index >= 0 && typeof d.name === "string");
        }
    } catch {
        // Keep automatic selection and saved indices usable if discovery fails.
    } finally {
        clearTimeout(timeout);
    }
}

function gpuOptions(selected) {
    const choices = [{ text: "Automatic (follow ComfyUI)", value: -1 }];
    for (const { index, name } of devices) {
        const duplicate = devices.some(d => d.index !== index && d.name === name);
        const label = duplicate ? `${name} (GPU ${index})` : name;
        choices.push({ text: name ? label : `GPU ${index}`, value: index });
    }
    // Keep an existing selection visible even if the server's hardware changed.
    if (Number.isInteger(selected) && selected >= 0 && !devices.some(d => d.index === selected)) {
        choices.push({ text: `GPU ${selected} (unavailable)`, value: selected });
    }
    return choices;
}

function integer(value, fallback, min, max) {
    const n = Math.round(Number(value ?? fallback));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

function setting(group, key, name, defaultValue, options = {}) {
    const id = `JRW GPU Stats.${group}.${key}`;
    config[key] = defaultValue;
    const type = options.type ?? "boolean";
    settings.push({
        id, name, defaultValue, type, ...options,
        onChange(value) {
            if (key === "GpuIndex") {
                value = integer(value, defaultValue, -1, 99999);
            } else if (type === "slider") {
                value = integer(value, defaultValue, options.attrs.min, options.attrs.max);
            } else if (type === "boolean") {
                value = typeof value === "boolean" ? value : defaultValue;
            } else if (!options.options.includes(value)) {
                value = defaultValue;
            }
            if (value === config[key]) return;
            config[key] = value;
            if (!panel) return;
            const threshold = key.startsWith("Warning") || key.startsWith("Critical");
            if (threshold) validateLevels(key);
            if (key === "GpuIndex") panel.clear();
            panel.configure(threshold);
            if (["Enabled", "RefreshSeconds", "GpuIndex"].includes(key)) refresh(key === "GpuIndex");
        },
    });
    return id;
}

function slider(min, max, tooltip) {
    return { type: "slider", attrs: { min, max, step: 1 }, tooltip };
}

setting("Monitor", "Enabled", "Show JRW GPU Stats overlay", true, {
    tooltip: "Turn off to hide the panel and stop polling in this tab.",
});
setting("Monitor", "GpuIndex", "GPU to monitor", -1, {
    type: "combo", options: gpuOptions,
    tooltip: "Follow ComfyUI or monitor a specific GPU. Your workflow keeps using the same device.",
});
setting("Monitor", "RefreshSeconds", "Refresh interval (seconds)", 3, {
    ...slider(1, 10, "Choose a whole number of seconds from 1 to 10."),
    migrateDeprecatedValue: value => integer(value, 3, 1, 10),
});
setting("Monitor", "Locked", "Lock position and size", false, {
    tooltip: "Disable dragging and resizing. Use the reset position command to restore defaults.",
});
setting("Monitor", "KeepBehindPanels", "Keep behind UI panels", true, {
    tooltip: "Let the console, sidebars and menus cover the overlay.",
});
setting("Monitor", "HighDensity", "High density", true, {
    tooltip: "Tighten spacing and show power beside GPU core usage in compact layouts.",
});
setting("Monitor", "Theme", "Theme", "ComfyUI", {
    type: "combo", options: ["ComfyUI", "jrw"],
});
setting("Monitor", "TransparentBackground", "Transparent background", false, {
    tooltip: "Hide the background, border and shadow. Overrides background opacity.",
});
setting("Monitor", "Opacity", "Background opacity (%)", 100,
    slider(0, 100, "Keep readings opaque. Set to zero to hide the border and shadow too."));

const metrics = {
    cpu: "CPU", ram: "RAM", temp: "GPU temperature", load: "GPU core", vram: "VRAM", power: "Power",
};
const visibilityKey = id => "Show" + id[0].toUpperCase() + id.slice(1);
for (const [id, label] of Object.entries(metrics)) {
    setting("Metrics", visibilityKey(id), "Show " + label, true);
}
setting("Metrics", "FreeVram", "Show free VRAM", false, {
    tooltip: "Show free GiB instead of used GiB. The bar, percentage and alerts still track usage.",
});
setting("Metrics", "ShowPeak", "Show peak VRAM", false, {
    tooltip: "Highest sampled usage for this GPU in this tab. Short spikes can be missed.",
});
setting("Metrics", "History", "Show 60-second GPU graphs", false, {
    tooltip: "Show history for visible GPU core and VRAM metrics, using the existing refresh rate.",
});

const alerts = {};
for (const [id, label, suffix, unit, max, warning, critical] of [
    ["temp", "GPU temperature", "Temperature", "°C", 110, 75, 85],
    ["ram", "RAM usage", "Ram", "%", 100, 85, 95],
    ["vram", "VRAM usage", "Vram", "%", 100, 85, 95],
]) {
    // Preserve the original temperature setting IDs.
    const group = id === "temp" ? "Monitor" : "Alerts";
    const low = "Warning" + suffix, high = "Critical" + suffix;
    const lowId = setting(group, low, `${label} — warning (${unit})`, warning,
        slider(1, max - 1, "Amber at or above this value. Must stay below critical."));
    const highId = setting(group, high, `${label} — critical (${unit})`, critical,
        slider(2, max, "Red at or above this value. Must stay above warning."));
    alerts[id] = { low, high, lowId, highId };
}
setting("Alerts", "Indicators", "Show warning symbols", false, {
    tooltip: "Add a triangle for warnings and an exclamation mark for critical readings.",
});

function validateLevels(changed) {
    for (const { low, high, lowId, highId } of Object.values(alerts)) {
        if (config[low] < config[high]) continue;
        // Move the opposite slider, preserving the user's most recent edit.
        const raise = changed === low;
        const value = raise ? config[low] + 1 : config[high] - 1;
        config[raise ? high : low] = value;
        Promise.resolve(app.extensionManager?.setting?.set?.(raise ? highId : lowId, value))
            .catch(error => console.warn("JRW GPU Stats could not save alert threshold", error));
    }
}

function level(id, value, previous) {
    if (!Number.isFinite(value)) return "";
    const { low, high } = alerts[id];
    // Require a two-degree or two-percentage-point fall before clearing an alert.
    if (value >= config[high] || (previous === "critical" && value > config[high] - 2)) return "critical";
    if (value >= config[low] || (previous && value > Math.max(0, config[low] - 2))) return "warning";
    return "";
}

function mountPanel(host) {
    // Keep the overlay outside the canvas's pan/zoom transform.
    const canvas = document.getElementById("graph-canvas") ?? app.canvas?.canvas;
    const layer = config.KeepBehindPanels && canvas?.isConnected ? canvas.parentElement : null;
    const parent = layer ?? document.body;
    host.toggleAttribute("data-behind-panels", config.KeepBehindPanels);
    if (host.parentElement !== parent) parent.append(host);
}

function row(id, name) {
    return `<div class="row" id="${id}">
        <span class="label">${name}</span>
        <span class="track" aria-hidden="true"><i></i></span>
        <span class="value">${dash}</span><span class="detail"></span>
    </div>`;
}

function graph(id, label) {
    return `<div id="${id}-graph" class="graph">
        <span class="label">${label}</span>
        <div class="plot">
            <svg viewBox="0 0 600 100" preserveAspectRatio="none" role="img"
                 aria-label="${label} usage over the last 60 seconds, 0 to 100 percent">
                <path vector-effect="non-scaling-stroke"></path>
            </svg>
            <span class="point" hidden></span>
        </div>
    </div>`;
}

const gib = n => (n / 1073741824).toFixed(1);
function usage(data) {
    const { used, total } = data ?? {};
    return Number.isFinite(used) && Number.isFinite(total) && total > 0 && used >= 0 && used <= total
        ? used / total * 100 : null;
}

function sparkline(history, key, now) {
    let path = "", last;
    for (const point of history) {
        if (now - point.time > 60000) continue;
        const value = point[key];
        if (!Number.isFinite(value)) {
            last = undefined;
            continue;
        }
        const x = Math.round(600 - (now - point.time) / 100);
        const y = 100 - Math.round(value);
        // Break the line across hidden tabs, failed polls and missing sensors.
        const start = last === undefined || point.time - last > point.interval + 1500;
        path += start ? `M${x},${y}h0` : `L${x},${y}`;
        last = point.time;
    }
    return path;
}

function createPanel() {
    const host = document.createElement("aside");
    host.id = ID;
    host.setAttribute("aria-label", "JRW GPU Stats");
    const root = host.attachShadow({ mode: "open" });
    // Only static labels enter this markup. Sensor readings use textContent.
    root.innerHTML = `
      <div class="panel">
        <section id="system">
          <h2>System</h2>
          ${row("cpu", "CPU")}
          ${row("ram", "RAM")}
        </section>
        <section id="device">
          <h2><span id="gpu">GPU</span><span id="model"></span><span id="temp">${dash}</span></h2>
          ${row("load", "Core")}
          ${row("vram", "VRAM")}
          ${row("power", "Power")}
        </section>
      </div>
      <div id="extras">
        <div id="peak"><span class="label">Peak VRAM</span><span id="peak-value"></span>
          <button type="button" title="Reset observed peak VRAM">Reset</button>
        </div>
        <div id="graphs">
          ${graph("load", "Core")}${graph("vram", "VRAM")}
        </div>
      </div>
      <div class="grip" aria-hidden="true"></div>
      <div class="edge left" aria-hidden="true"></div>
      <div class="edge right" aria-hidden="true"></div>`;

    const el = id => root.getElementById(id);
    const grip = root.querySelector(".grip");
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = new URL("./monitor.css", import.meta.url).href;
    host.style.visibility = "hidden";
    let position;
    css.onload = () => {
        css.onload = null;
        position = positionPanel(host, grip);
        host.style.visibility = "visible";
    };
    css.onerror = () => {
        host.remove();
        config.Enabled = false;
        console.warn("JRW GPU Stats could not load its stylesheet");
    };
    root.prepend(css);

    const peaks = new Map();
    const history = [];
    let sample, index, error = "";
    const levels = {};
    function updateAlert(id, value) {
        const node = el(id);
        const state = levels[id] = level(id, value, levels[id]);
        if (state) node.dataset.level = state;
        else delete node.dataset.level;
        const reading = id === "temp" ? node : node.querySelector(".value");
        if (state) reading.setAttribute("aria-label", reading.textContent + " " + state);
        else reading.removeAttribute("aria-label");
    }
    function meter(id, value, suffix = "%", detail = "") {
        const node = el(id);
        const valid = Number.isFinite(value);
        node.querySelector(".value").textContent = valid ? Math.round(value) + suffix : dash;
        node.querySelector(".detail").textContent = detail;
        const percent = valid && suffix === "%" ? Math.min(100, Math.max(0, value)) : 0;
        node.querySelector("i").style.width = percent + "%";
    }
    function memory(id, data) {
        const percent = usage(data);
        let detail = "";
        if (percent !== null) {
            const free = id === "vram" && config.FreeVram;
            const available = data.free ?? data.total - data.used;
            detail = free ? gib(available) + " GiB free" : gib(data.used) + " / " + gib(data.total) + " GiB";
        }
        meter(id, percent, "%", detail);
        updateAlert(id, percent === null ? null : Math.round(percent));
    }
    function render() {
        const gpu = sample?.gpu;
        host.toggleAttribute("data-offline", !!error);
        const number = gpu?.index ?? config.GpuIndex;
        el("gpu").textContent = number >= 0 ? "GPU " + number : "GPU";
        const model = typeof gpu?.name === "string" ? gpu.name.trim() : "";
        el("model").textContent = error || model.replace(/^NVIDIA\s+(GeForce\s+)?/i, "").replace(/\s+GPU$/i, "");
        grip.title = (error || model ? (error || model) + "\n" : "") + GRIP_HINT;
        const temperature = Number.isFinite(gpu?.temperature) ? Math.round(gpu.temperature) : null;
        el("temp").textContent = temperature === null ? dash : temperature + "°C";
        updateAlert("temp", temperature);
        meter("cpu", sample?.cpu);
        memory("ram", sample?.ram);
        meter("load", gpu?.load);
        memory("vram", gpu);
        meter("power", gpu?.watts, " W");
        const peak = peaks.get(index);
        el("peak-value").textContent = peak == null ? dash : gib(peak) + " GiB";
        if (config.History) {
            const now = performance.now();
            for (const id of ["load", "vram"]) {
                const chart = el(id + "-graph");
                chart.querySelector("path").setAttribute("d", sparkline(history, id, now));
                const last = history.at(-1);
                const point = chart.querySelector(".point");
                point.hidden = !Number.isFinite(last?.[id]) || now - last.time > 60000;
                if (!point.hidden) {
                    point.style.right = (now - last.time) / 600 + "%";
                    point.style.bottom = last[id] + "%";
                }
            }
        }
    }

    function resetPeak() {
        peaks.delete(index);
        render();
    }
    root.querySelector("#peak button").addEventListener("click", resetPeak);

    function clear() {
        history.length = 0;
        index = sample = undefined;
        error = "";
        render();
    }

    return {
        host, clear, resetPeak,
        resetPosition: () => position?.reset(),
        configure(resetLevels = false) {
            mountPanel(host);
            host.dataset.theme = config.Theme;
            host.style.setProperty("--opacity", config.Opacity + "%");
            host.toggleAttribute("data-transparent", config.TransparentBackground || !config.Opacity);
            host.toggleAttribute("data-locked", config.Locked);
            host.toggleAttribute("data-indicators", config.Indicators);
            for (const id of Object.keys(metrics)) el(id).hidden = !config[visibilityKey(id)];
            const system = config.ShowCpu || config.ShowRam;
            const device = config.ShowTemp || config.ShowLoad || config.ShowVram || config.ShowPower
                || config.ShowPeak || !system;
            el("system").hidden = !system;
            el("device").hidden = !device;
            host.toggleAttribute("data-single", !system || !device);
            host.toggleAttribute("data-pair", config.ShowLoad && config.ShowPower);
            el("peak").hidden = !config.ShowPeak;
            el("load-graph").hidden = !config.ShowLoad;
            el("vram-graph").hidden = !config.ShowVram;
            el("graphs").hidden = !config.History || !(config.ShowLoad || config.ShowVram);
            el("extras").hidden = !config.ShowPeak && el("graphs").hidden;
            if (!config.History) history.length = 0;
            if (resetLevels) for (const key of Object.keys(levels)) levels[key] = "";
            render();
            position?.place();
        },
        receive(data, message = "") {
            const gpu = data?.gpu;
            if (data && index !== gpu?.index) {
                history.length = 0;
                levels.temp = levels.vram = "";
                index = gpu?.index;
            }
            sample = data;
            error = message;
            const vram = usage(gpu);
            if (vram !== null && Number.isInteger(index)) {
                peaks.set(index, Math.max(peaks.get(index) ?? 0, gpu.used));
            }
            if (config.History) {
                const time = performance.now();
                while (history.length && time - history[0].time > 60000) history.shift();
                history.push({ time, interval: config.RefreshSeconds * 1000, load: gpu?.load, vram });
            }
            render();
        },
    };
}

function positionPanel(host, grip) {
    const minWidth = 232, defaultWidth = 458, lineWidth = 860, maxWidth = 920;
    const clampWidth = (px, limit = innerWidth) => Math.min(limit, maxWidth, Math.max(minWidth, px));
    let pos, drag, width = defaultWidth;
    try {
        const saved = JSON.parse(localStorage.getItem(POSITION));
        if (Number.isFinite(saved?.x) && Number.isFinite(saved?.y)) pos = saved;
        if (Number.isFinite(saved?.width)) width = clampWidth(saved.width, maxWidth);
    } catch { /* Storage is optional. */ }

    function place() {
        const w = clampWidth(width);
        const single = host.hasAttribute("data-single");
        const columnsWidth = config.HighDensity ? 426 : 452;
        host.toggleAttribute("data-dense", config.HighDensity);
        host.style.width = w + "px";
        host.dataset.layout = w >= lineWidth ? "line" : w >= 704 ? "rows" : !single && w >= columnsWidth ? "columns" : "stack";
        const sectionWidth = single || w < columnsWidth ? w : w / 2;
        const track = Math.round(sectionWidth * 0.52 - 65);
        host.style.setProperty("--track", (config.HighDensity ? Math.min(48, track) : Math.max(50, track)) + "px");
        const maxX = innerWidth - w;
        const maxY = innerHeight - host.offsetHeight;
        host.style.left = Math.max(0, Math.min(maxX, pos?.x ?? maxX - 18)) + "px";
        host.style.top = Math.max(0, Math.min(maxY, pos?.y ?? 122)) + "px";
    }
    function save() {
        if (!pos) return;
        try {
            pos = { x: host.offsetLeft, y: host.offsetTop, width };
            localStorage.setItem(POSITION, JSON.stringify(pos));
        } catch { /* Still movable in private browsing contexts. */ }
    }
    function resizeFrom(edge, px) {
        const { left, right, top } = host.getBoundingClientRect();
        const fromLeft = edge === "left";
        const limit = fromLeft ? right : innerWidth - left;
        width = clampWidth(fromLeft ? right - px : px - left, limit);
        pos = { x: fromLeft ? right - width : left, y: top };
        place();
    }
    for (const edge of host.shadowRoot.querySelectorAll(".edge")) {
        const side = edge.classList.contains("left") ? "left" : "right";
        edge.addEventListener("pointerdown", e => {
            if (e.button !== 0 || !e.isPrimary) return;
            e.preventDefault();
            edge.setPointerCapture(e.pointerId);
        });
        edge.addEventListener("pointermove", e => {
            if (edge.hasPointerCapture(e.pointerId)) resizeFrom(side, e.clientX);
        });
        edge.addEventListener("lostpointercapture", save);
    }
    grip.addEventListener("pointerdown", e => {
        if (e.button !== 0 || !e.isPrimary) return;
        grip.setPointerCapture(e.pointerId);
        drag = { id: e.pointerId, dx: e.clientX - host.offsetLeft, dy: e.clientY - host.offsetTop };
    });
    grip.addEventListener("pointermove", e => {
        if (drag?.id !== e.pointerId) return;
        pos = { x: e.clientX - drag.dx, y: e.clientY - drag.dy };
        place();
    });
    grip.addEventListener("lostpointercapture", e => {
        if (drag?.id !== e.pointerId) return;
        drag = null;
        save();
    });
    function reset() {
        pos = undefined;
        width = defaultWidth;
        try { localStorage.removeItem(POSITION); } catch { /* Optional storage. */ }
        place();
    }
    grip.addEventListener("dblclick", reset);
    window.addEventListener("resize", place);
    place();
    return { place, reset };
}

function poll(panel) {
    let timer, pending, failures = 0, immediate = false;
    const active = () => config.Enabled && !document.hidden;
    async function read() {
        clearTimeout(timer);
        panel.host.toggleAttribute("data-disabled", !config.Enabled);
        if (!active()) {
            immediate = false;
            if (!config.Enabled) panel.clear();
            pending?.abort();
            return;
        }
        // ComfyUI may replace the canvas or its parent when switching workspaces.
        mountPanel(panel.host);
        if (pending) {
            immediate = true;
            return;
        }
        const start = performance.now();
        const controller = pending = new AbortController();
        let timedOut = false;
        const timeout = setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, 5000);
        const query = config.GpuIndex < 0 ? "" : "?gpu=" + config.GpuIndex;
        try {
            const res = await app.api.fetchApi("/jrw-gpu-stats/stats" + query, {
                signal: controller.signal, cache: "no-store", skipStatusRetry: true,
            });
            if (!res.ok) throw new Error(res.status === 400 ? "GPU unavailable" : "Reconnecting…");
            const data = await res.json();
            if (active() && !controller.signal.aborted) {
                failures = 0;
                panel.receive(data);
            }
        } catch (error) {
            if (active() && (timedOut || !controller.signal.aborted)) {
                failures++;
                panel.receive(null, error.message === "GPU unavailable" ? error.message : "Reconnecting…");
            }
        } finally {
            clearTimeout(timeout);
            pending = null;
            if (active()) {
                const interval = config.RefreshSeconds * 1000;
                const delay = failures ? Math.min(30000, interval * 2 ** failures)
                    : Math.max(100, interval - (performance.now() - start));
                timer = setTimeout(read, immediate ? 0 : delay);
            }
            immediate = false;
        }
    }
    refresh = (abort = false) => {
        failures = 0;
        if (abort) pending?.abort();
        read();
    };
    document.addEventListener("visibilitychange", () => refresh());
    read();
}

app.registerExtension({
    name: "JRW.GpuStats",
    settings,
    commands: [{
        id: "JRW.GpuStats.ResetPosition",
        label: "JRW GPU Stats — Reset position and size",
        function: () => panel?.resetPosition(),
    }, {
        id: "JRW.GpuStats.ResetPeak",
        label: "JRW GPU Stats — Reset peak VRAM",
        function: () => panel?.resetPeak(),
    }],
    async setup() {
        if (panel || document.getElementById(ID)) return;
        const store = app.extensionManager?.setting;
        for (const setting of settings) {
            const value = store?.get(setting.id);
            if (value != null) setting.onChange(value);
        }
        validateLevels();
        panel = createPanel();
        panel.configure();
        poll(panel);
        await loadDevices();
    },
});
