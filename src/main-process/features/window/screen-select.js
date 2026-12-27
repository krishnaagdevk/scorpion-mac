// Select and copy without a highlight anyone else can see. A layer that screen capture skips takes the
// drag, so the app underneath never selects anything; the text inside the box is read from a picture
// of the screen and put on the clipboard. The InterviewNote window stays above the layer.
const path = require('path');

const IDLE_CLOSE_MS = 15000; // the layer takes every click, so it must not stay by accident

// Tesseract drops leading spaces. Put them back from where each line starts, so code keeps its shape.
function layoutText(blocks = []) {
  const lines = (blocks || [])
    .flatMap((block) => block.paragraphs || [])
    .flatMap((paragraph) => paragraph.lines || [])
    .map((line) => ({ text: String(line.text || '').trim(), x0: line.bbox.x0, x1: line.bbox.x1 }))
    .filter((line) => line.text);
  if (!lines.length) return '';
  const widths = lines.map((line) => (line.x1 - line.x0) / line.text.length).sort((a, b) => a - b);
  const charWidth = widths[Math.floor(widths.length / 2)] || 1;
  const left = Math.min(...lines.map((line) => line.x0));
  return lines.map((line) => ' '.repeat(Math.round((line.x0 - left) / charWidth)) + line.text).join('\n');
}

// Screen text is small for OCR, so the picture is enlarged first. A Retina picture already has twice
// the pixels, and enlarging it three times again only made reading slower, not better.
function ocrScale(screenScale) {
  return screenScale >= 2 ? 2 : 3;
}

function createScreenSelect({
  app,
  getMainWindow,
  isHiddenFromCapture = () => true,
  hasOwnPointer = () => false
}) {
  const { BrowserWindow, clipboard, desktopCapturer, ipcMain, screen } = require('electron');
  let layer = null;
  let display = null;
  let idleTimer = null;
  let workerPromise = null;

  function close() {
    clearTimeout(idleTimer);
    const old = layer;
    layer = null;
    if (old && !old.isDestroyed()) old.destroy();
  }

  function closeIn(ms) {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(close, ms);
  }

  function getWorker() {
    workerPromise ||= require('tesseract.js')
      .createWorker('eng', 1, { cachePath: app.getPath('userData') })
      .catch((error) => {
        workerPromise = null;
        throw error;
      });
    return workerPromise;
  }

  async function read({ x, y, width, height }) {
    const scale = display.scaleFactor;
    // macOS may place the layer below the menu bar, not at the top of the screen.
    const placed = layer.getContentBounds();
    const left = x + placed.x - display.bounds.x;
    const top = y + placed.y - display.bounds.y;
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: {
        width: Math.round(display.size.width * scale),
        height: Math.round(display.size.height * scale)
      }
    });
    const source = sources.find((s) => s.display_id === String(display.id)) || sources[0];
    const crop = source.thumbnail.crop({
      x: Math.round(left * scale),
      y: Math.round(top * scale),
      width: Math.round(width * scale),
      height: Math.round(height * scale)
    });
    const image = crop.resize({ width: crop.getSize().width * ocrScale(scale), quality: 'best' }).toPNG();
    const worker = await getWorker();
    const { data } = await worker.recognize(image, {}, { blocks: true });
    return layoutText(data.blocks);
  }

  ipcMain.on('screen-select-cancel', close);
  ipcMain.handle('screen-select-done', async (event, box) => {
    if (!layer || event.sender !== layer.webContents) return '';
    clearTimeout(idleTimer);
    let message;
    try {
      const text = await read(box);
      if (text) clipboard.writeText(text);
      message = text ? `Copied ${text.length} characters` : 'No text found there';
    } catch (error) {
      console.error('Hidden select failed:', error.message);
      message = 'Could not read the screen';
    }
    closeIn(1200);
    return message;
  });

  function toggle() {
    if (layer) return close();
    getWorker().catch(() => {}); // start the reader while the box is being dragged
    display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const win = new BrowserWindow({
      ...display.bounds,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      focusable: false, // the app being read keeps the focus
      skipTaskbar: true,
      hasShadow: false,
      enableLargerThanScreen: true,
      show: false,
      type: 'toolbar',
      webPreferences: { preload: path.join(__dirname, '../../../windows/select/preload.js'), sandbox: true }
    });
    layer = win;
    win.setContentProtection(isHiddenFromCapture());
    if (process.platform === 'darwin') {
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    }
    win.loadFile(path.join(__dirname, '../../../windows/select/index.html'), {
      query: { ownPointer: hasOwnPointer() ? '1' : '' }
    });
    win.once('ready-to-show', () => {
      if (win !== layer) return;
      win.showInactive();
      win.setAlwaysOnTop(false); // off first: see the 'show' handler in windows/assistant/window.js
      win.setAlwaysOnTop(true, 'floating');
      getMainWindow()?.moveTop(); // text in our own window is selected the ordinary way
      closeIn(IDLE_CLOSE_MS);
    });
  }

  return { toggle, close };
}

module.exports = { createScreenSelect, layoutText, ocrScale };
