const fs = require('fs');
const os = require('os');
const path = require('path');
const screenshot = require('screenshot-desktop');

let nativeImage = null;
try {
  nativeImage = require('electron')?.nativeImage || null;
} catch (_) {
  nativeImage = null;
}

// From Windows 10 2004 a protected window is already left out of captures, so there is no need to
// fade it out first (which the user sees as a flicker, and which costs SCREENSHOT_DELAY).
function isExcludedFromCapture(win, platform = process.platform, release = os.release()) {
  return platform === 'win32'
    && Number(release.split('.')[2]) >= 19041
    && win.isContentProtected?.() === true;
}

const MAX_VISION_IMAGE_WIDTH = 1280;
const VISION_JPEG_QUALITY = 82;
const THUMBNAIL_WIDTH = 480;

function createScreenshotManager({
  app,
  getMainWindow,
  getAppEnvironment,
  sendToRenderer,
  ensureAccess = async () => {}, // throws when the system does not allow screenshots
  onScreenshotCaptured
}) {
  // `archived`: from before "Clear transcript". Still in the Screenshots tab, but only sent when asked for by id.
  let screenshots = [];
  let screenshotSequence = 0;
  let screenshotInProgress = false;

  // The ones with these ids; without a list, those of the current chat.
  function select(includeIds = null) {
    return Array.isArray(includeIds)
      ? screenshots.filter((entry) => includeIds.includes(entry.id))
      : screenshots.filter((entry) => !entry.archived);
  }

  function nextScreenshotId() {
    screenshotSequence += 1;
    return `ss-${Date.now()}-${screenshotSequence}`;
  }

  function normalizeScreenshotEntry(entry) {
    if (!entry) return null;

    if (typeof entry === 'string') {
      return {
        id: null,
        path: entry,
        timestamp: null
      };
    }

    if (typeof entry.path === 'string') {
      return {
        id: typeof entry.id === 'string' ? entry.id : null,
        path: entry.path,
        timestamp: typeof entry.timestamp === 'string' ? entry.timestamp : null
      };
    }

    return null;
  }

  function getScreenshotsDir() {
    return app?.isPackaged
      ? path.join(app.getPath('userData'), 'captures')
      : path.join(os.tmpdir(), 'app-captures');
  }

  function ensureScreenshotsDir() {
    const screenshotsDir = getScreenshotsDir();
    if (!fs.existsSync(screenshotsDir)) {
      fs.mkdirSync(screenshotsDir, { recursive: true, mode: 0o700 });
    }
    return screenshotsDir;
  }

  function cleanupScreenshotFile(entry) {
    const normalizedEntry = normalizeScreenshotEntry(entry);
    if (normalizedEntry && fs.existsSync(normalizedEntry.path)) {
      fs.unlinkSync(normalizedEntry.path);
    }
  }

  async function takeStealthScreenshot() {
    if (screenshotInProgress) {
      console.log('Screenshot already in progress, skipping');
      return null;
    }

    const mainWindow = getMainWindow();
    const appEnvironment = getAppEnvironment();

    if (!mainWindow || mainWindow.isDestroyed()) {
      throw new Error('Main window not available');
    }

    screenshotInProgress = true;
    const currentOpacity = mainWindow.getOpacity();
    try {
      await ensureAccess();
      console.log('Taking stealth screenshot...');
      const screenshotDelay = appEnvironment?.screenshotDelay || 300;

      const fade = !isExcludedFromCapture(mainWindow);
      if (fade) {
        mainWindow.setOpacity(0.01);
        await new Promise((resolve) => setTimeout(resolve, screenshotDelay));
      }

      const screenshotsDir = ensureScreenshotsDir();
      const screenshotPath = path.join(screenshotsDir, `capture-${Date.now()}.png`);

      await screenshot({ filename: screenshotPath });

      const screenshotEntry = {
        id: nextScreenshotId(),
        path: screenshotPath,
        timestamp: new Date().toISOString()
      };

      screenshots.push(screenshotEntry);
      if (screenshots.length > appEnvironment.maxScreenshots) {
        cleanupScreenshotFile(screenshots.shift());
      }

      if (fade) mainWindow.setOpacity(currentOpacity);

      console.log(`Screenshot captured (total: ${getScreenshotsCount()})`);

      sendToRenderer('screenshot-taken-stealth', {
        count: getScreenshotsCount(),
        screenshotId: screenshotEntry.id,
        timestamp: screenshotEntry.timestamp
      });

      if (typeof onScreenshotCaptured === 'function') {
        Promise.resolve()
          .then(() => onScreenshotCaptured(screenshotEntry))
          .catch((err) => {
            console.warn('Background screenshot hook notice:', err?.message || err);
          });
      }

      return screenshotPath;
    } catch (error) {
      try {
        mainWindow.setOpacity(Number.isFinite(currentOpacity) ? currentOpacity : 1.0);
      } catch (_) {
        // no-op
      }
      console.error('Stealth screenshot error:', error);
      throw error;
    } finally {
      screenshotInProgress = false;
    }
  }

  async function buildImagePartsFromScreenshots({ strict = true, includeIds = null } = {}) {
    const usableEntries = [];

    for (const entry of select(includeIds)) {
      const normalizedEntry = normalizeScreenshotEntry(entry);
      if (!normalizedEntry) continue;

      if (fs.existsSync(normalizedEntry.path)) {
        usableEntries.push(normalizedEntry);
        continue;
      }

      console.error(`Screenshot file not found: ${normalizedEntry.path}`);
      if (strict) {
        throw new Error(`Screenshot file not found: ${normalizedEntry.path}`);
      }
    }

    const imageParts = usableEntries.map((entry) => {
      if (nativeImage) {
        try {
          let img = nativeImage.createFromPath(entry.path);
          if (img && !img.isEmpty()) {
            const { width } = img.getSize();
            if (width > MAX_VISION_IMAGE_WIDTH) {
              img = img.resize({ width: MAX_VISION_IMAGE_WIDTH, quality: 'good' });
            }
            const jpegBuffer = img.toJPEG(VISION_JPEG_QUALITY);
            if (jpegBuffer && jpegBuffer.length > 0) {
              return {
                inlineData: {
                  data: jpegBuffer.toString('base64'),
                  mimeType: 'image/jpeg'
                }
              };
            }
          }
        } catch (err) {
          console.warn('Screenshot JPEG optimization fallback to PNG:', err?.message || err);
        }
      }

      const imageData = fs.readFileSync(entry.path);
      return {
        inlineData: {
          data: imageData.toString('base64'),
          mimeType: 'image/png'
        }
      };
    });

    return {
      imageParts,
      entries: usableEntries
    };
  }

  function listScreenshots() {
    return screenshots.map(({ id, timestamp }) => ({ id, timestamp }));
  }

  // A data URL, because the page may not read files.
  function getScreenshotImage({ id, full = false } = {}) {
    const entry = screenshots.find((item) => item.id === id);
    if (!entry || !fs.existsSync(entry.path)) return null;
    if (!full && nativeImage) {
      const img = nativeImage.createFromPath(entry.path);
      if (!img.isEmpty()) {
        const jpeg = img.resize({ width: THUMBNAIL_WIDTH, quality: 'good' }).toJPEG(80);
        return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
      }
    }
    return `data:image/png;base64,${fs.readFileSync(entry.path).toString('base64')}`;
  }

  function deleteScreenshot({ id } = {}) {
    const entry = screenshots.find((item) => item.id === id);
    if (entry) {
      cleanupScreenshotFile(entry);
      screenshots = screenshots.filter((item) => item !== entry);
    }
    return { success: true, count: getScreenshotsCount() };
  }

  // A fresh chat. The files stay until the app closes, or are deleted one by one.
  function clearStealth() {
    screenshots.forEach((entry) => {
      entry.archived = true;
    });

    console.log('Context cleared');
    return { success: true };
  }

  function cleanupTransientResources() {
    screenshots.forEach((entry) => {
      cleanupScreenshotFile(entry);
    });

    try {
      const screenshotsDir = getScreenshotsDir();
      if (fs.existsSync(screenshotsDir)) {
        for (const file of fs.readdirSync(screenshotsDir)) {
          if (file.startsWith('capture-') && file.endsWith('.png')) {
            fs.rmSync(path.join(screenshotsDir, file), { force: true });
          }
        }
      }
    } catch (_) {
      // no-op
    }

    screenshots = [];
    screenshotSequence = 0;
  }

  function getScreenshotsCount() {
    return select().length;
  }

  function hasScreenshots(includeIds = null) {
    return select(includeIds).length > 0;
  }

  return {
    buildImagePartsFromScreenshots,
    cleanupTransientResources,
    clearStealth,
    deleteScreenshot,
    getScreenshotImage,
    getScreenshotsCount,
    hasScreenshots,
    listScreenshots,
    takeStealthScreenshot
  };
}

module.exports = {
  createScreenshotManager
};
