/* ─────────────────────────────────────────────
   Eagle Color Picker — plugin.js
   Chromium 107 + Node 16 environment
   v2: pan + scroll-zoom viewport
───────────────────────────────────────────── */

// ── State ──────────────────────────────────
const MAX_HISTORY = 5;
let colorHistory = [];
let pickedColor = null;
let currentFormat = "hex";
let imageLoaded = false;
let sourceImg = null;

// Viewport transform
let vZoom = 1;
let vPanX = 0;
let vPanY = 0;
const ZOOM_MIN = 0.05;
const ZOOM_MAX = 32;
const ZOOM_STEP = 0.12;

// Pan state
let isPanning = false;
let panStartX = 0,
  panStartY = 0;
let panStartPX = 0,
  panStartPY = 0;

// ── DOM refs ───────────────────────────────
const displayCanvas = document.getElementById("imageCanvas");
const dCtx = displayCanvas.getContext("2d", { willReadFrequently: true });
const wrapper = document.getElementById("canvasWrapper");
const loupe = document.getElementById("loupe");
const loupeCanvas = document.getElementById("loupeCanvas");
const loupeCtx = loupeCanvas.getContext("2d", { willReadFrequently: true });
const emptyState = document.getElementById("emptyState");
const mainSwatch = document.getElementById("mainSwatch");
const hexDisplay = document.getElementById("hexDisplay");
const rgbDisplay = document.getElementById("rgbDisplay");
const copyBtn = document.getElementById("copyBtn");
const historyEl = document.getElementById("historySwatches");
const toast = document.getElementById("toast");
const refreshBtn = document.getElementById("refreshBtn");
const resetViewBtn = document.getElementById("resetViewBtn");
const zoomLabel = document.getElementById("zoomLabel");

// Offscreen canvas holds full-res pixels for accurate sampling
const offscreen = document.createElement("canvas");
const offscreenCtx = offscreen.getContext("2d", { willReadFrequently: true });

// ── Color math ─────────────────────────────
function toHex(r, g, b) {
  return (
    "#" +
    [r, g, b]
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()
  );
}
function toRgb(r, g, b) {
  return `rgb(${r}, ${g}, ${b})`;
}
function toHsl(r, g, b) {
  const rn = r / 255,
    gn = g / 255,
    bn = b / 255;
  const max = Math.max(rn, gn, bn),
    min = Math.min(rn, gn, bn);
  let h = 0,
    s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
        break;
      case gn:
        h = ((bn - rn) / d + 2) / 6;
        break;
      case bn:
        h = ((rn - gn) / d + 4) / 6;
        break;
    }
  }
  return `hsl(${Math.round(h * 360)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`;
}

function formatColor(r, g, b, fmt) {
  if (fmt === "hex") return toHex(r, g, b);
  if (fmt === "rgb") return toRgb(r, g, b);
  if (fmt === "hsl") return toHsl(r, g, b);
  return toHex(r, g, b);
}

// ── Viewport helpers ───────────────────────
function screenToImage(sx, sy) {
  return {
    x: Math.round((sx - vPanX) / vZoom),
    y: Math.round((sy - vPanY) / vZoom),
  };
}

function fitView() {
  if (!sourceImg) return;
  const ww = wrapper.clientWidth;
  const wh = wrapper.clientHeight;
  vZoom = Math.min(
    ww / sourceImg.naturalWidth,
    wh / sourceImg.naturalHeight,
    1,
  );
  vPanX = (ww - sourceImg.naturalWidth * vZoom) / 2;
  vPanY = (wh - sourceImg.naturalHeight * vZoom) / 2;
}

function updateZoomLabel() {
  if (zoomLabel) zoomLabel.textContent = Math.round(vZoom * 100) + "%";
}

// ── Render ─────────────────────────────────
function render() {
  if (!sourceImg || !imageLoaded) return;
  const ww = wrapper.clientWidth;
  const wh = wrapper.clientHeight;
  displayCanvas.width = ww;
  displayCanvas.height = wh;
  dCtx.clearRect(0, 0, ww, wh);
  dCtx.imageSmoothingEnabled = vZoom < 3;
  dCtx.drawImage(
    sourceImg,
    0,
    0,
    sourceImg.naturalWidth,
    sourceImg.naturalHeight,
    vPanX,
    vPanY,
    sourceImg.naturalWidth * vZoom,
    sourceImg.naturalHeight * vZoom,
  );
  updateZoomLabel();
}

// ── Load image ─────────────────────────────
function loadImageFromPath(filePath) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.src = filePath.startsWith("file://")
      ? filePath
      : `file:///${filePath.replace(/\\/g, "/")}`;
    img.onload = () => resolve(img);
    img.onerror = reject;
  });
}

// ── Loupe ──────────────────────────────────
const LOUPE_SIZE = 80;
const LOUPE_ZOOM = 6;
const LOUPE_HALF = LOUPE_SIZE / 2;
const SAMPLE_HALF = Math.floor(LOUPE_HALF / LOUPE_ZOOM);

function renderLoupe(imgX, imgY) {
  loupeCtx.clearRect(0, 0, LOUPE_SIZE, LOUPE_SIZE);
  loupeCtx.imageSmoothingEnabled = false;
  const sw = SAMPLE_HALF * 2;
  loupeCtx.drawImage(
    offscreen,
    imgX - SAMPLE_HALF,
    imgY - SAMPLE_HALF,
    sw,
    sw,
    0,
    0,
    LOUPE_SIZE,
    LOUPE_SIZE,
  );
}

// ── Color UI ───────────────────────────────
function setPickedColor(r, g, b) {
  pickedColor = { r, g, b };
  mainSwatch.style.background = toHex(r, g, b);
  hexDisplay.textContent = formatColor(r, g, b, currentFormat);
  rgbDisplay.textContent = `${r}, ${g}, ${b}`;
}

// ── History ─────────────────────────────────
function addToHistory(r, g, b) {
  const hex = toHex(r, g, b);
  if (colorHistory.length && colorHistory[0].hex === hex) return;
  colorHistory.unshift({ r, g, b, hex });
  if (colorHistory.length > MAX_HISTORY) colorHistory.pop();
  renderHistory();
}

function renderHistory() {
  historyEl.innerHTML = "";
  for (let i = 0; i < MAX_HISTORY; i++) {
    const div = document.createElement("div");
    div.className = "history-swatch";
    if (colorHistory[i]) {
      const { r, g, b, hex } = colorHistory[i];
      div.style.background = hex;
      div.title = formatColor(r, g, b, currentFormat);
      div.addEventListener("click", () => {
        setPickedColor(r, g, b);
        copyColorToClipboard(r, g, b);
      });
    } else {
      div.classList.add("empty");
    }
    historyEl.appendChild(div);
  }
}

// ── Clipboard ───────────────────────────────
async function copyColorToClipboard(r, g, b, btn) {
  const value = formatColor(r, g, b, currentFormat);
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = value;
    ta.style.cssText = "position:fixed;opacity:0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
  }
  showToast(`Copied ${value}`);
  if (btn) {
    btn.classList.add("copied");
    btn.textContent = "Copied!";
    setTimeout(() => {
      btn.classList.remove("copied");
      btn.textContent = "Copy";
    }, 1500);
  }
}

// ── Toast ────────────────────────────────────
let toastTimer;
function showToast(msg) {
  toast.textContent = msg;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 1800);
}

// ── Wrapper coord helper ─────────────────────
function wrapperCoords(e) {
  const r = wrapper.getBoundingClientRect();
  return { wx: e.clientX - r.left, wy: e.clientY - r.top };
}

// ── Mouse: pan + pick ───────────────────────
wrapper.addEventListener("mousedown", (e) => {
  if (!imageLoaded) return;
  // Middle-click OR alt+left-drag = pan
  if (e.button === 1 || (e.button === 0 && e.altKey)) {
    e.preventDefault();
    isPanning = true;
    const { wx, wy } = wrapperCoords(e);
    panStartX = wx;
    panStartY = wy;
    panStartPX = vPanX;
    panStartPY = vPanY;
    wrapper.style.cursor = "grabbing";
  }
});

wrapper.addEventListener("mousemove", (e) => {
  if (!imageLoaded) return;
  const { wx, wy } = wrapperCoords(e);

  if (isPanning) {
    vPanX = panStartPX + (wx - panStartX);
    vPanY = panStartPY + (wy - panStartY);
    render();
    loupe.style.display = "none";
    return;
  }

  const { x, y } = screenToImage(wx, wy);
  if (
    !sourceImg ||
    x < 0 ||
    y < 0 ||
    x >= sourceImg.naturalWidth ||
    y >= sourceImg.naturalHeight
  ) {
    loupe.style.display = "none";
    return;
  }

  const px = offscreenCtx.getImageData(x, y, 1, 1).data;
  setPickedColor(px[0], px[1], px[2]);

  loupe.style.left = wx + "px";
  loupe.style.top = wy + "px";
  loupe.style.display = "block";
  renderLoupe(x, y);
});

window.addEventListener("mouseup", () => {
  if (isPanning) {
    isPanning = false;
    wrapper.style.cursor = imageLoaded ? "crosshair" : "default";
  }
});

wrapper.addEventListener("mouseleave", () => {
  if (!isPanning) loupe.style.display = "none";
});

wrapper.addEventListener("click", (e) => {
  if (!imageLoaded || isPanning || e.altKey || e.button !== 0) return;
  const { wx, wy } = wrapperCoords(e);
  const { x, y } = screenToImage(wx, wy);
  if (
    !sourceImg ||
    x < 0 ||
    y < 0 ||
    x >= sourceImg.naturalWidth ||
    y >= sourceImg.naturalHeight
  )
    return;

  const px = offscreenCtx.getImageData(x, y, 1, 1).data;
  setPickedColor(px[0], px[1], px[2]);
  addToHistory(px[0], px[1], px[2]);
  copyColorToClipboard(px[0], px[1], px[2], copyBtn);
});

// ── Scroll to zoom ──────────────────────────
wrapper.addEventListener(
  "wheel",
  (e) => {
    if (!imageLoaded) return;
    e.preventDefault();
    const { wx, wy } = wrapperCoords(e);
    const factor = e.deltaY < 0 ? 1 + ZOOM_STEP : 1 / (1 + ZOOM_STEP);
    const newZoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, vZoom * factor));
    if (newZoom === vZoom) return;
    // Keep the point under the cursor fixed
    vPanX = wx - (wx - vPanX) * (newZoom / vZoom);
    vPanY = wy - (wy - vPanY) * (newZoom / vZoom);
    vZoom = newZoom;
    render();
    // Update loupe
    const { x, y } = screenToImage(wx, wy);
    if (
      sourceImg &&
      x >= 0 &&
      y >= 0 &&
      x < sourceImg.naturalWidth &&
      y < sourceImg.naturalHeight
    ) {
      renderLoupe(x, y);
    }
  },
  { passive: false },
);

// ── Keyboard shortcuts ──────────────────────
window.addEventListener("keydown", (e) => {
  if (!imageLoaded) return;
  const cx = wrapper.clientWidth / 2,
    cy = wrapper.clientHeight / 2;
  if (e.key === "0" || e.key === "f") {
    fitView();
    render();
  }
  if (e.key === "=" || e.key === "+") zoomAt(cx, cy, 1 + ZOOM_STEP * 3);
  if (e.key === "-") zoomAt(cx, cy, 1 / (1 + ZOOM_STEP * 3));
});

function zoomAt(cx, cy, factor) {
  const newZoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, vZoom * factor));
  vPanX = cx - (cx - vPanX) * (newZoom / vZoom);
  vPanY = cy - (cy - vPanY) * (newZoom / vZoom);
  vZoom = newZoom;
  render();
}

// ── Reset / fit button ───────────────────────
if (resetViewBtn) {
  resetViewBtn.addEventListener("click", () => {
    fitView();
    render();
  });
}

// ── Copy button ──────────────────────────────
copyBtn.addEventListener("click", () => {
  if (!pickedColor) return;
  copyColorToClipboard(pickedColor.r, pickedColor.g, pickedColor.b, copyBtn);
});

// ── Format buttons ───────────────────────────
document.querySelectorAll(".fmt-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document
      .querySelectorAll(".fmt-btn")
      .forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    currentFormat = btn.dataset.fmt;
    if (pickedColor)
      hexDisplay.textContent = formatColor(
        pickedColor.r,
        pickedColor.g,
        pickedColor.b,
        currentFormat,
      );
    renderHistory();
  });
});

// ── Load selected item ───────────────────────
async function loadSelectedItem() {
  imageLoaded = false;
  sourceImg = null;
  emptyState.style.display = "flex";
  dCtx.clearRect(0, 0, displayCanvas.width, displayCanvas.height);
  if (zoomLabel) zoomLabel.textContent = "—";

  try {
    const items = await eagle.item.getSelected();
    if (!items || items.length === 0) {
      emptyState.querySelector("p").textContent =
        "Select an image in Eagle to begin";
      return;
    }
    const item = items[0];
    const url = item.thumbnailUrl || item.fileURL;
    if (!url) {
      emptyState.querySelector("p").textContent =
        "Could not load image preview";
      return;
    }

    const img = await loadImageFromPath(url);

    // Populate offscreen for pixel-accurate reads
    offscreen.width = img.naturalWidth;
    offscreen.height = img.naturalHeight;
    offscreenCtx.clearRect(0, 0, img.naturalWidth, img.naturalHeight);
    offscreenCtx.drawImage(img, 0, 0);

    sourceImg = img;
    fitView();
    render();
    imageLoaded = true;
    emptyState.style.display = "none";
    wrapper.style.cursor = "crosshair";
  } catch (err) {
    console.error("loadSelectedItem error", err);
    emptyState.querySelector("p").textContent = "Error loading image";
  }
}

// ── Resize observer ─────────────────────────
new ResizeObserver(() => {
  if (imageLoaded) render();
}).observe(wrapper);

// ── Refresh button ───────────────────────────
refreshBtn.addEventListener("click", loadSelectedItem);

// ── Eagle lifecycle ──────────────────────────
eagle.onPluginCreate(async () => {
  renderHistory();
  await loadSelectedItem();
});
eagle.onPluginShow(async () => {
  await loadSelectedItem();
});
eagle.onPluginRun(async () => {
  await loadSelectedItem();
});
