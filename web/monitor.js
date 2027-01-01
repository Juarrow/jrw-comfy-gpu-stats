import { app } from "../../scripts/app.js";

const ID = "jrw-gpu-stats";
const SETTING = "JRW GPU Stats.Monitor.RefreshSeconds";
const DEFAULT_SECONDS = 3;
const ENABLED = "JRW GPU Stats.Monitor.Enabled";
const DENSITY = "JRW GPU Stats.Monitor.HighDensity";
const THEME = "JRW GPU Stats.Monitor.Theme";
const TRANSPARENT = "JRW GPU Stats.Monitor.TransparentBackground";
const BEHIND_PANELS = "JRW GPU Stats.Monitor.KeepBehindPanels";
const DEFAULT_THEME = "ComfyUI";
const POSITION = ID + ".position";
const GRIP_HINT = "Drag to move · Drag either edge to resize";
let enabled = true;
let highDensity = true;
let theme = DEFAULT_THEME;
let transparent = false;
let behindPanels = true;
let updateLayout;
const dash = "—";
let seconds = DEFAULT_SECONDS;
let refresh;

function wholeSeconds(value) {
    const n = Math.round(Number(value ?? DEFAULT_SECONDS));
    return Number.isFinite(n) ? Math.min(10, Math.max(1, n)) : DEFAULT_SECONDS;
}

function changeInterval(value) {
    const next = wholeSeconds(value);
    if (seconds === next) return;
    seconds = next;
    refresh?.();
}

function showOverlay(value) {
    const next = value !== false;
    if (enabled === next) return;
    enabled = next;
    refresh?.();
}

function changeDensity(value) {
    const next = value !== false;
    if (highDensity === next) return;
    highDensity = next;
    updateLayout?.();
}

function changeTheme(value) {
    theme = value === "jrw" ? "jrw" : DEFAULT_THEME;
    const host = document.getElementById(ID);
    if (host) host.dataset.theme = theme;
}

function changeTransparency(value) {
    transparent = value === true;
    document.getElementById(ID)?.toggleAttribute("data-transparent", transparent);
}

function mountPanel(host) {
    // The canvas and the panel splitter have separate stacking contexts.
    // Keep the overlay outside the canvas's pan/zoom transform.
    const canvas = document.getElementById("graph-canvas") ?? app.canvas?.canvas;
    const layer = behindPanels && canvas?.isConnected ? canvas.parentElement : null;
    const parent = layer ?? document.body;
    host.toggleAttribute("data-behind-panels", behindPanels);
    if (host.parentElement !== parent) parent.append(host);
}

function changeLayer(value) {
    behindPanels = value !== false;
    const host = document.getElementById(ID);
    if (host) mountPanel(host);
}

function row(id, name) {
    return `<div class="row" id="${id}">
        <span class="label">${name}</span>
        <span class="track" aria-hidden="true"><i></i></span>
        <span class="value">${dash}</span><span class="detail"></span>
    </div>`;
}

function createPanel() {
    const host = document.createElement("aside");
    host.id = ID;
    host.dataset.theme = theme;
    host.toggleAttribute("data-transparent", transparent);
    host.setAttribute("aria-label", "JRW GPU Stats");
    const root = host.attachShadow({ mode: "open" });
    // Only static labels enter this markup. Sensor readings use textContent.
    root.innerHTML = `
      <div class="panel">
        <section>
          <h2>System</h2>
          ${row("cpu", "CPU")}
          ${row("ram", "RAM")}
        </section>
        <section>
          <h2><span id="gpu">GPU</span><span id="model"></span><span id="temp">${dash}</span></h2>
          ${row("load", "Core")}
          ${row("vram", "VRAM")}
          ${row("power", "Power")}
        </section>
      </div>
      <div class="grip" aria-hidden="true" title="${GRIP_HINT}"></div>
      <div class="edge left" aria-hidden="true"></div>
      <div class="edge right" aria-hidden="true"></div>`;

    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = new URL("./monitor.css", import.meta.url).href;
    host.style.visibility = "hidden";
    css.onload = () => {
        // Moving the shadow host can reload the stylesheet.
        css.onload = null;
        positionPanel(host, root.querySelector(".grip"));
        host.style.visibility = "visible";
    };
    css.onerror = () => host.remove();
    root.prepend(css);
    mountPanel(host);

    const el = (id) => root.getElementById(id);
    function meter(id, value, suffix = "%", detail = "") {
        const node = el(id);
        const valid = Number.isFinite(value);
        node.querySelector(".value").textContent = valid ? Math.round(value) + suffix : dash;
        node.querySelector(".detail").textContent = detail;
        const percent = valid && suffix === "%" ? Math.min(100, Math.max(0, value)) : 0;
        node.querySelector("i").style.width = percent + "%";
    }
    function memory(id, data) {
        const { used, total } = data ?? {};
        if (!Number.isFinite(used) || !Number.isFinite(total) || total <= 0) {
            meter(id, null);
            return;
        }
        const gib = n => (n / 1073741824).toFixed(1);
        meter(id, used / total * 100, "%", gib(used) + " / " + gib(total) + " GiB");
    }
    return {
        host,
        render(sample) {
            const gpu = sample?.gpu;
            host.toggleAttribute("data-offline", !sample);
            el("gpu").textContent = Number.isInteger(gpu?.index) ? "GPU " + gpu.index : "GPU";
            const model = typeof gpu?.name === "string" ? gpu.name.trim() : "";
            el("model").textContent = model.replace(/^NVIDIA\s+(GeForce\s+)?/i, "").replace(/\s+GPU$/i, "");
            root.querySelector(".grip").title = (model ? model + "\n" : "") + GRIP_HINT;
            el("temp").textContent = Number.isFinite(gpu?.temperature)
                ? Math.round(gpu.temperature) + "°C" : dash;
            meter("cpu", sample?.cpu);
            memory("ram", sample?.ram);
            meter("load", gpu?.load);
            memory("vram", gpu);
            meter("power", gpu?.watts, " W");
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
        const columnsWidth = highDensity ? 426 : 452;
        host.toggleAttribute("data-dense", highDensity);
        host.style.width = w + "px";
        host.dataset.layout = w >= lineWidth ? "line" : w >= 704 ? "rows" : w >= columnsWidth ? "columns" : "stack";
        const sectionWidth = w < columnsWidth ? w : w / 2;
        const track = Math.round(sectionWidth * 0.52 - 65);
        host.style.setProperty("--track", (highDensity ? Math.min(48, track) : Math.max(50, track)) + "px");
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
    updateLayout = place;
    window.addEventListener("resize", place);
    place();
}

function poll(panel) {
    let timer, pending, immediate = false;
    const active = () => enabled && panel.host.isConnected && !document.hidden;
    async function read() {
        clearTimeout(timer);
        panel.host.toggleAttribute("data-disabled", !enabled);
        if (!active()) {
            immediate = false;
            if (!enabled) panel.render(null);
            pending?.abort();
            return;
        }
        if (pending) {
            immediate = true;
            return;
        }
        const start = performance.now();
        pending = new AbortController();
        const timeout = setTimeout(() => pending.abort(), 5000);
        try {
            const res = await app.api.fetchApi("/jrw-gpu-stats/stats", {
                signal: pending.signal, cache: "no-store", skipStatusRetry: true,
            });
            if (!res.ok) throw new Error("Stats unavailable");
            const data = await res.json();
            if (active() && !pending.signal.aborted) panel.render(data);
        } catch {
            if (active()) panel.render(null);
        } finally {
            clearTimeout(timeout);
            pending = null;
            if (active()) {
                const delay = Math.max(100, seconds * 1000 - (performance.now() - start));
                timer = setTimeout(read, immediate ? 0 : delay);
            }
            immediate = false;
        }
    }
    refresh = read;
    document.addEventListener("visibilitychange", read);
    read();
}

app.registerExtension({
    name: "JRW.GpuStats",
    settings: [{
        id: ENABLED,
        name: "Show JRW GPU Stats overlay",
        tooltip: "Turn off to hide the panel and stop polling in this tab.",
        type: "boolean",
        defaultValue: true,
        onChange: showOverlay,
    }, {
        id: BEHIND_PANELS,
        name: "Keep behind UI panels",
        tooltip: "Let the console, sidebars and menus cover the overlay. Turn off to float above the canvas UI.",
        type: "boolean",
        defaultValue: true,
        onChange: changeLayer,
    }, {
        id: THEME,
        name: "Theme",
        tooltip: "Follow ComfyUI’s colors or use the original jrw dark palette.",
        type: "combo",
        options: [DEFAULT_THEME, "jrw"],
        defaultValue: DEFAULT_THEME,
        onChange: changeTheme,
    }, {
        id: TRANSPARENT,
        name: "Transparent background",
        tooltip: "Hide the panel background, outer border and shadow while keeping the readings visible.",
        type: "boolean",
        defaultValue: false,
        onChange: changeTransparency,
    }, {
        id: DENSITY,
        name: "High density",
        tooltip: "Tighten spacing and show power beside GPU core usage in stacked and two-column layouts.",
        type: "boolean",
        defaultValue: true,
        onChange: changeDensity,
    }, {
        id: SETTING,
        name: "JRW GPU Stats refresh interval (seconds)",
        type: "slider",
        tooltip: "Choose a whole number of seconds from 1 to 10.",
        attrs: { min: 1, max: 10, step: 1 },
        migrateDeprecatedValue: wholeSeconds,
        defaultValue: DEFAULT_SECONDS,
        onChange: changeInterval,
    }],
    setup() {
        if (document.getElementById(ID)) return;
        const settings = app.extensionManager?.setting;
        showOverlay(settings?.get(ENABLED) ?? enabled);
        changeLayer(settings?.get(BEHIND_PANELS) ?? behindPanels);
        changeTheme(settings?.get(THEME) ?? theme);
        changeTransparency(settings?.get(TRANSPARENT) ?? transparent);
        changeDensity(settings?.get(DENSITY) ?? highDensity);
        changeInterval(settings?.get(SETTING) ?? seconds);
        poll(createPanel());
    },
});
