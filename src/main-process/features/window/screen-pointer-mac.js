// InterviewNote's own pointer over the whole screen, for macOS. NOT a Node file: it is run by
// screen-pointer.js with `osascript -l JavaScript`, which every Mac has, so nothing is compiled.
// Hides the system pointer and draws the arrow of stealth-cursor.js in a click-through window that
// screen capture skips. macOS shows its own pointer again as soon as this process ends, however it ends.
ObjC.import('AppKit');
ObjC.import('CoreGraphics');
ObjC.bindFunction('getppid', ['int', []]);
ObjC.bindFunction('CGMainDisplayID', ['unsigned int', []]);
ObjC.bindFunction('CGDisplayHideCursor', ['int', ['unsigned int']]);
ObjC.bindFunction('CGCursorIsVisible', ['bool', []]);
// Private, but the only way for a program that is not in front to hide the pointer.
ObjC.bindFunction('CGSMainConnectionID', ['int', []]);
ObjC.bindFunction('CGSSetConnectionProperty', ['int', ['int', 'int', 'id', 'id']]);

const SIDE = 32;
const HOT = 4; // where the tip is in the picture, from the top left
const SCALE = 1 / 1.3; // the size of .stealth-virtual-cursor in styles.css

function drawArrow() {
  const color = (r, g, b) => $.NSColor.colorWithSRGBRedGreenBlueAlpha(r / 255, g / 255, b / 255, 1);
  const at = (x, y) => $.NSMakePoint(HOT + x * SCALE, SIDE - HOT - y * SCALE);
  const image = $.NSImage.alloc.initWithSize($.NSMakeSize(SIDE, SIDE));
  image.lockFocus;
  const arrow = $.NSBezierPath.bezierPath;
  arrow.moveToPoint(at(0, 0));
  [[6.8, 19.2], [10.4, 12.2], [17.8, 9.2]].forEach(([x, y]) => arrow.lineToPoint(at(x, y)));
  arrow.closePath;
  arrow.lineWidth = 1.8 * SCALE;
  arrow.lineJoinStyle = 1; // round
  color(255, 255, 255).setFill;
  arrow.fill;
  color(15, 23, 42).setStroke;
  arrow.stroke;
  image.unlockFocus;
  return image;
}

function run(argv) {
  const parent = Number(argv[0]);
  const hideFromCapture = argv[1] === 'true';
  const app = $.NSApplication.sharedApplication;
  app.setActivationPolicy(2); // no Dock icon, never in front

  const win = $.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer($.NSMakeRect(0, 0, SIDE, SIDE), 0, 2, false);
  win.opaque = false;
  win.backgroundColor = $.NSColor.clearColor;
  win.hasShadow = false;
  win.ignoresMouseEvents = true;
  win.level = 2147483630; // above menus and full-screen apps
  win.collectionBehavior = 1 | 16 | 64 | 256; // every Space, stays put, not in window cycling, over full screen
  win.sharingType = hideFromCapture ? 0 : 1;
  const view = $.NSImageView.alloc.initWithFrame($.NSMakeRect(0, 0, SIDE, SIDE));
  view.image = drawArrow();
  win.contentView = view;

  const connection = $.CGSMainConnectionID();
  $.CGSSetConnectionProperty(connection, connection, $('SetsCursorInBackground'), $.NSNumber.numberWithBool(true));

  let lastX = null;
  let lastY = null;
  const place = () => {
    const mouse = $.NSEvent.mouseLocation;
    if (mouse.x === lastX && mouse.y === lastY) return;
    lastX = mouse.x;
    lastY = mouse.y;
    win.setFrameOrigin($.NSMakePoint(mouse.x - HOT, mouse.y - SIDE + HOT));
  };
  place();
  win.orderFrontRegardless;
  $.CGDisplayHideCursor($.CGMainDisplayID());

  const say = (text) =>
    $.NSFileHandle.fileHandleWithStandardOutput.writeData($(`${text}\n`).dataUsingEncoding(4));
  let ticks = 0;
  let ready = false;
  const loop = $.NSRunLoop.currentRunLoop;
  // The parent changes when the app is gone.
  while ($.getppid() === parent) {
    loop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(1 / 60));
    place();
    ticks += 1;
    // macOS shows its pointer again whenever another app comes to the front.
    if ($.CGCursorIsVisible()) $.CGDisplayHideCursor($.CGMainDisplayID());
    if (!ready && !$.CGCursorIsVisible()) {
      ready = true;
      say('ready');
    }
    if (!ready && ticks > 180) throw new Error('macOS did not hide the pointer');
  }
}
