'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { getKeyboardShortcutAccelerator, getKeyboardShortcuts, getKeyboardShortcutById } = require('../src/config');
const { createWindowController } = require('../src/main-process/features/window/window-controller');
const { initStealthCursor, initInputOnlyFocus } = require('../src/windows/common/stealth-cursor');

test('regenerator-runtime is resolvable and loads cleanly', () => {
  assert.doesNotThrow(() => {
    require('regenerator-runtime/runtime');
  });
});

test('keyboard shortcuts include togglePointerVisibility with Alt+Shift+M', () => {
  const shortcuts = getKeyboardShortcuts();
  const shortcut = shortcuts.find((s) => s.id === 'togglePointerVisibility');
  assert.ok(shortcut, 'togglePointerVisibility shortcut should be defined');
  assert.equal(shortcut.accelerator, 'Alt+Shift+M');
  assert.equal(getKeyboardShortcutAccelerator('togglePointerVisibility'), 'Alt+Shift+M');
  assert.equal(getKeyboardShortcutById('togglePointerVisibility').accelerator, 'Alt+Shift+M');
});

test('createWindowController starts with the normal mouse pointer', () => {
  const sentEvents = [];
  const registeredShortcuts = {};

  const controller = createWindowController({
    app: { dock: { hide() {} } },
    screen: {
      getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1080 } })
    },
    globalShortcut: {
      register: (accelerator, handler) => {
        registeredShortcuts[accelerator] = handler;
        return true;
      },
      unregisterAll: () => {}
    },
    createAssistantWindow: () => ({
      isDestroyed: () => false,
      webContents: {
        on: () => {},
        send: (channel, data) => sentEvents.push({ channel, data })
      },
      setOpacity: () => {},
      setPosition: () => {},
      getBounds: () => ({ x: 0, y: 0, width: 600, height: 400 }),
      setBounds: () => {}
    }),
    getAppEnvironment: () => ({ hideFromScreenCapture: true, nodeEnv: 'test' }),
    sendToRenderer: (channel, data) => sentEvents.push({ channel, data })
  });

  // The normal pointer until the user asks for the hidden one
  assert.equal(controller.getPointerMode(), 'system');

  // Toggle should switch to the hidden pointer
  const toggleRes1 = controller.togglePointerVisibility();
  assert.equal(toggleRes1.mode, 'stealth');
  assert.equal(controller.getPointerMode(), 'stealth');

  // Toggle again should switch back to the normal one
  const toggleRes2 = controller.togglePointerVisibility();
  assert.equal(toggleRes2.mode, 'system');
  assert.equal(controller.getPointerMode(), 'system');

  // Explicit setPointerMode
  controller.setPointerMode('system');
  assert.equal(controller.getPointerMode(), 'system');

  // Invalid mode should fall back to the normal pointer
  controller.setPointerMode('stealth');
  controller.setPointerMode('unknown-invalid');
  assert.equal(controller.getPointerMode(), 'system');

  // Verify IPC events were sent to renderer
  const pointerEvents = sentEvents.filter((e) => e.channel === 'set-pointer-visibility');
  assert.ok(pointerEvents.length >= 3);
  const lastEvent = pointerEvents[pointerEvents.length - 1];
  assert.equal(lastEvent.data.mode, 'system');
  assert.equal(lastEvent.data.isSystem, true);
  assert.equal(lastEvent.data.isHidden, false);

  // Verify shortcut registration
  controller.registerShortcuts();
  assert.ok(typeof registeredShortcuts['Alt+Shift+M'] === 'function');
  assert.ok(typeof registeredShortcuts['Control+Alt+M'] === 'function');
});

test('StealthCursor client module handles mock DOM and mode transitions', async () => {
  // Simple DOM mock
  const classList = new Set();
  const mockDocEl = {
    classList: {
      add: (c) => classList.add(c),
      remove: (c) => classList.delete(c),
      contains: (c) => classList.has(c)
    }
  };

  const cursorClassList = new Set();
  const mockCursorEl = {
    id: 'stealth-virtual-cursor',
    classList: {
      add: (c) => cursorClassList.add(c),
      remove: (c) => cursorClassList.delete(c),
      contains: (c) => cursorClassList.has(c)
    },
    style: {},
    setAttribute: () => {},
    parentNode: { removeChild: () => {} }
  };

  const originalDoc = global.document;
  const originalWin = global.window;

  global.document = {
    documentElement: mockDocEl,
    getElementById: (id) => (id === 'stealth-virtual-cursor' ? mockCursorEl : null),
    createElement: () => mockCursorEl,
    body: { appendChild: () => {} }
  };

  const eventListeners = {};
  global.window = {
    addEventListener: (type, fn) => {
      eventListeners[type] = fn;
    },
    removeEventListener: (type) => {
      delete eventListeners[type];
    },
    requestAnimationFrame: (cb) => cb()
  };

  try {
    let modeChanges = [];
    const client = initStealthCursor({
      onModeChange: (m) => modeChanges.push(m)
    });

    assert.equal(client.getMode(), 'system');
    assert.ok(!mockDocEl.classList.contains('stealth-cursor-mode'));

    client.setMode('stealth');
    assert.ok(mockDocEl.classList.contains('stealth-cursor-mode'));
    assert.ok(!mockCursorEl.classList.contains('cursor-hidden'));

    client.setMode('hidden');
    assert.equal(client.getMode(), 'hidden');
    assert.ok(mockDocEl.classList.contains('stealth-cursor-mode'));
    assert.ok(mockCursorEl.classList.contains('cursor-hidden'));

    client.setMode('system');
    assert.equal(client.getMode(), 'system');
    assert.ok(!mockDocEl.classList.contains('stealth-cursor-mode'));

    client.destroy();
  } finally {
    global.document = originalDoc;
    global.window = originalWin;
  }
});

test('initInputOnlyFocus enables focus only for text-editable targets and resets on non-editable/blur', async () => {
  const docHandlers = {};
  const winHandlers = {};
  const originalDoc = global.document;
  const originalWin = global.window;

  const focusableCalls = [];
  let focusedEl = null;

  const makeEl = (tagName, type = 'text') => ({
    tagName,
    type,
    disabled: false,
    readOnly: false,
    focus: () => { focusedEl = tagName; },
    blur: () => { focusedEl = null; },
    closest: (sel) => (sel.includes(tagName.toLowerCase()) ? makeEl(tagName, type) : null)
  });

  const textareaEl = makeEl('TEXTAREA');
  const buttonEl = {
    tagName: 'BUTTON',
    closest: () => null
  };
  const rangeEl = makeEl('INPUT', 'range');

  global.document = {
    activeElement: null,
    addEventListener: (name, fn) => { docHandlers[name] = fn; },
    removeEventListener: (name) => { delete docHandlers[name]; }
  };
  global.window = {
    addEventListener: (name, fn) => { winHandlers[name] = fn; },
    removeEventListener: (name) => { delete winHandlers[name]; }
  };

  try {
    const cleanup = initInputOnlyFocus((enabled) => {
      focusableCalls.push(enabled);
    });

    // Clicking a button or range slider must not request focus
    docHandlers.pointerdown({ target: buttonEl });
    docHandlers.pointerdown({ target: rangeEl });
    assert.deepEqual(focusableCalls, []);

    // Clicking a textarea enables focus
    docHandlers.pointerdown({ target: textareaEl });
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(focusableCalls, [true]);
    assert.equal(focusedEl, 'TEXTAREA');

    // Clicking a non-editable element drops focus
    docHandlers.pointerdown({ target: buttonEl });
    assert.deepEqual(focusableCalls, [true, false]);

    // Escape inside editable field drops focus
    docHandlers.pointerdown({ target: textareaEl });
    await new Promise((r) => setTimeout(r, 0));
    global.document.activeElement = textareaEl;
    docHandlers.keydown({ key: 'Escape' });
    assert.deepEqual(focusableCalls, [true, false, true, false]);

    cleanup();
  } finally {
    global.document = originalDoc;
    global.window = originalWin;
  }
});

test('initSelectionCopySupport enables temporary focus for non-empty selection, copies on Ctrl+C, and restores stealth focus', async () => {
  const { initSelectionCopySupport } = require('../src/windows/common/stealth-cursor');
  const docHandlers = {};
  const winHandlers = {};
  const originalDoc = global.document;
  const originalWin = global.window;

  const focusableCalls = [];
  const copiedTexts = [];
  let selectedString = '';
  let rangesCleared = false;

  global.document = {
    activeElement: null,
    addEventListener: (type, fn) => {
      docHandlers[type] = fn;
    },
    removeEventListener: (type) => {
      delete docHandlers[type];
    }
  };

  global.window = {
    addEventListener: (type, fn) => {
      winHandlers[type] = fn;
    },
    removeEventListener: (type) => {
      delete winHandlers[type];
    },
    getSelection: () => ({
      toString: () => selectedString,
      removeAllRanges: () => {
        rangesCleared = true;
        selectedString = '';
      }
    })
  };

  try {
    const cleanup = initSelectionCopySupport({
      setFocusable: (enabled) => focusableCalls.push(enabled),
      writeTextToClipboard: async (text) => {
        copiedTexts.push(text);
      }
    });

    // Empty pointerup does not enable focus
    docHandlers.pointerup();
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(focusableCalls, []);

    // Non-empty selection enables temporary focus and Ctrl+C copies exact selection
    selectedString = 'binary search O(log n)';
    docHandlers.pointerup();
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(focusableCalls, [true]);

    let prevented = false;
    docHandlers.keydown({
      key: 'c',
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      preventDefault: () => {
        prevented = true;
      }
    });
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(prevented, true);
    assert.deepEqual(copiedTexts, ['binary search O(log n)']);

    // Escape clears selection and restores non-focusable stealth mode
    docHandlers.keydown({ key: 'Escape' });
    assert.equal(rangesCleared, true);
    assert.deepEqual(focusableCalls, [true, false]);

    cleanup();
  } finally {
    global.document = originalDoc;
    global.window = originalWin;
  }
});

test('whole-screen pointer: normal pointer comes back on switch-off, and after the helper dies', () => {
  const { EventEmitter } = require('node:events');
  const { createScreenPointer } = require('../src/main-process/features/window/screen-pointer');
  const calls = [];
  const changes = [];
  const children = [];
  const run = (call) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = Object.assign(new EventEmitter(), { end: () => { child.ended = true; } });
    calls.push(call);
    children.push(child);
    return child;
  };
  const helper = {
    start: (hidden) => run(`Run ${hidden}`),
    stop: (child) => child.stdin.end(),
    restore: () => run('Restore')
  };
  const pointer = createScreenPointer({ onChange: (active) => changes.push(active), helper });

  pointer.set(true);
  pointer.set(true);
  assert.equal(calls.length, 1);
  children[0].stdout.emit('data', 'ready');
  pointer.set(false);
  assert.equal(children[0].ended, true);
  children[0].emit('close');
  assert.deepEqual(changes, [true, false]);
  assert.equal(calls.length, 1);

  pointer.set(true);
  children[1].stdout.emit('data', 'ready');
  children[1].emit('close');
  assert.deepEqual(changes, [true, false, true, false]);
  assert.match(calls[2], /Restore/);
});

test('whole-screen pointer: a system without a helper leaves the pointer to the page', () => {
  const { createScreenPointer } = require('../src/main-process/features/window/screen-pointer');
  const pointer = createScreenPointer({ onChange: () => assert.fail('nothing to report'), helper: null });
  pointer.set(true);
  pointer.set(false);
  pointer.stop();
});

test('whole-screen pointer: stays the arrow over text, as in the main window', { skip: process.platform !== 'win32' }, () => {
  const { execFileSync } = require('node:child_process');
  const source = require('node:path').join(__dirname, '../src/main-process/features/window/screen-pointer.cs');
  // Asks Shape() what it would draw for Windows' text and resize pointers; the real pointer is not touched.
  const script = `
    $ErrorActionPreference = 'Stop'
    Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing,System.Core -TypeDefinition ([IO.File]::ReadAllText($env:POINTER_SOURCE))
    $type = [ScreenPointer]; $any = [Reflection.BindingFlags]'NonPublic,Public,Instance,Static'
    $form = [Runtime.Serialization.FormatterServices]::GetUninitializedObject($type)
    $known = New-Object 'Collections.Generic.Dictionary[IntPtr,int]'
    $type.GetField('known', $any).SetValue($form, $known)
    $infoType = $type.GetNestedType('CURSORINFO', $any)
    # Far off every screen: at a real point, an open Start menu or Task View would change the answer.
    $pointType = $type.GetNestedType('PT', $any)
    $nowhere = [Activator]::CreateInstance($pointType)
    $pointType.GetField('X').SetValue($nowhere, -32000); $pointType.GetField('Y').SetValue($nowhere, -32000)
    foreach ($id in 32513, 32644) {
      $handle = [IntPtr]$id; $known[$handle] = $id
      $info = [Activator]::CreateInstance($infoType)
      $infoType.GetField('flags', $any).SetValue($info, 1)
      $infoType.GetField('hCursor', $any).SetValue($info, $handle)
      $infoType.GetField('pos', $any).SetValue($info, $nowhere)
      $type.GetMethod('Shape', $any).Invoke($form, @($info, [uint32]0))
    }`;
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
    env: { ...process.env, POINTER_SOURCE: source },
    encoding: 'utf8'
  });
  assert.deepEqual(out.trim().split(/\s+/), ['32512', '32644']);
});
