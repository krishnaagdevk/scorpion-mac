// InterviewNote's own pointer, over the whole screen. Compiled and run by screen-pointer.js (C# 5).
// Windows' pointer pictures are swapped for empty ones and the same arrow is drawn in a click-through
// window that screen capture skips. Everything is put back when stdin closes, so also if the app crashes.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

public class ScreenPointer : Form {
  [StructLayout(LayoutKind.Sequential)] struct PT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct CURSORINFO { public int cbSize, flags; public IntPtr hCursor; public PT pos; }
  [StructLayout(LayoutKind.Sequential, Pack = 1)] struct BLEND { public byte Op, Flags, Alpha, Format; }
  [DllImport("user32.dll")] static extern bool GetCursorInfo(ref CURSORINFO info);
  [DllImport("user32.dll")] static extern IntPtr LoadCursor(IntPtr instance, IntPtr id);
  [DllImport("user32.dll")] static extern IntPtr CreateCursor(IntPtr instance, int x, int y, int w, int h, byte[] and, byte[] xor);
  [DllImport("user32.dll")] static extern bool SetSystemCursor(IntPtr cursor, uint id);
  [DllImport("user32.dll")] static extern bool SystemParametersInfo(uint action, uint a, IntPtr b, uint flags);
  [DllImport("user32.dll", SetLastError = true)] static extern bool SetWindowDisplayAffinity(IntPtr window, uint affinity);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int w, int h, uint flags);
  [DllImport("user32.dll")] static extern bool UpdateLayeredWindow(IntPtr window, IntPtr screen, IntPtr pos, ref Size size, IntPtr source, ref PT from, int key, ref BLEND blend, int flags);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(PT point);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr window, uint which);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("user32.dll")] static extern bool GetWindowBand(IntPtr window, out uint band);
  [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr window);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
  [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr item);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr item);
  [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
  [DllImport("dwmapi.dll")] static extern int DwmFlush();

  const float POINTER_SHRINK = 1.3f; // The same size as .stealth-virtual-cursor in styles.css.
  const uint RELOAD_CURSORS = 0x57;
  const int ARROW = 32512, TEXT = 32513;
  static readonly int[] Ids = { ARROW, TEXT, 32514, 32515, 32516, 32642, 32643, 32644, 32645, 32646, 32648, 32649, 32650, 32651, 32671, 32672 };

  readonly Dictionary<IntPtr, int> known = new Dictionary<IntPtr, int>();
  bool blank;

  public static void Restore() { SystemParametersInfo(RELOAD_CURSORS, 0, IntPtr.Zero, 0); }

  // Empty pictures only while this window really shows the pointer; the real ones otherwise.
  void SetBlank(bool on) {
    if (blank == on) return;
    blank = on;
    if (!on) { Restore(); return; }
    var and = Enumerable.Repeat((byte)255, 128).ToArray();
    foreach (int id in Ids) SetSystemCursor(CreateCursor(IntPtr.Zero, 0, 0, 32, 32, and, new byte[128]), (uint)id);
  }

  ScreenPointer() {
    FormBorderStyle = FormBorderStyle.None;
    ShowInTaskbar = false;
    StartPosition = FormStartPosition.Manual;
  }

  protected override bool ShowWithoutActivation { get { return true; } }
  protected override CreateParams CreateParams {
    get {
      var p = base.CreateParams;
      p.ExStyle |= 0x80000 | 0x20 | 0x8 | 0x80 | 0x8000000; // layered, click-through, topmost, tool window, never active
      return p;
    }
  }

  protected override void WndProc(ref Message m) {
    base.WndProc(ref m);
    // Mouse settings or the theme changed: Windows loaded its pictures again.
    if (m.Msg == 0x1A && (uint)m.WParam.ToInt64() == RELOAD_CURSORS && blank) { blank = false; SetBlank(true); }
  }

  // The hot spot is always at (16,16) in a 48x48 picture.
  static Bitmap Draw(int id, float scale) {
    int side = (int)Math.Ceiling(48 * scale);
    var bmp = new Bitmap(side, side, PixelFormat.Format32bppPArgb);
    using (var g = Graphics.FromImage(bmp))
    using (var dark = new Pen(Color.FromArgb(15, 23, 42), 4f))
    using (var light = new Pen(Color.White, 1.6f)) {
      g.SmoothingMode = SmoothingMode.AntiAlias;
      g.ScaleTransform(scale, scale);
      g.TranslateTransform(16, 16);
      int angle = id == 32644 ? 0 : id == 32642 ? 45 : id == 32645 ? 90 : id == 32643 ? 135 : -1;
      if (angle >= 0) {
        g.RotateTransform(angle);
        foreach (var pen in new[] { dark, light }) {
          g.DrawLine(pen, -9, 0, 9, 0);
          g.DrawLines(pen, new[] { new Point(-5, -4), new Point(-9, 0), new Point(-5, 4) });
          g.DrawLines(pen, new[] { new Point(5, -4), new Point(9, 0), new Point(5, 4) });
        }
      } else { // Same arrow as stealth-cursor.js.
        var arrow = new[] { new PointF(0, 0), new PointF(6.8f, 19.2f), new PointF(10.4f, 12.2f), new PointF(17.8f, 9.2f) };
        using (var edge = new Pen(Color.FromArgb(15, 23, 42), 1.8f) { LineJoin = LineJoin.Round })
        using (var dot = new SolidBrush(Color.FromArgb(14, 165, 233))) {
          g.FillPolygon(Brushes.White, arrow);
          g.DrawPolygon(edge, arrow);
          g.FillEllipse(dot, -0.5f, -0.5f, 3, 3);
        }
      }
    }
    return bmp;
  }

  void PaintShape(int id, float scale) {
    using (var bmp = Draw(id, scale)) {
      IntPtr dc = CreateCompatibleDC(IntPtr.Zero), picture = bmp.GetHbitmap(Color.FromArgb(0)), old = SelectObject(dc, picture);
      var size = bmp.Size; var from = new PT(); var blend = new BLEND { Alpha = 255, Format = 1 };
      UpdateLayeredWindow(Handle, IntPtr.Zero, IntPtr.Zero, ref size, dc, ref from, 0, ref blend, 2);
      SelectObject(dc, old); DeleteObject(picture); DeleteDC(dc);
    }
  }

  // What to draw at the pointer, or 0 to leave it to Windows or the app under it.
  int Shape(CURSORINFO info, uint appPid) {
    if (info.flags == 2) return 0; // Touch or pen.
    var window = GetAncestor(WindowFromPoint(info.pos), 2);
    uint band, pid;
    // Start, search and the like sit above every normal window, so this pointer would be under them.
    if (GetWindowBand(window, out band) && band > 1) return -1;
    int id;
    if (info.flags == 1 && known.TryGetValue(info.hCursor, out id)) return id == TEXT ? ARROW : id; // Selecting text keeps the arrow, as in InterviewNote's window.
    GetWindowThreadProcessId(window, out pid);
    return info.hCursor == IntPtr.Zero && pid == appPid ? ARROW : 0; // InterviewNote's page asks for no pointer.
  }

  void Loop(uint appPid, float userScale, ManualResetEvent stop) {
    int shape = 0, drawn = 0; float scale = 0; bool shown = false; var last = new PT();
    while (!stop.WaitOne(0)) {
      Application.DoEvents();
      var info = new CURSORINFO(); info.cbSize = Marshal.SizeOf(info);
      // Fails on the lock screen and on Windows' permission prompt, where nothing of ours can show.
      shape = GetCursorInfo(ref info) ? Shape(info, appPid) : -1;
      SetBlank(shape >= 0);
      if (shape > 0) {
        float now = GetDpiForWindow(Handle) / 96f * userScale;
        bool repaint = shape != drawn || now != scale;
        if (repaint) { PaintShape(shape, now); drawn = shape; scale = now; }
        if (repaint || !shown || info.pos.X != last.X || info.pos.Y != last.Y) {
          int hot = (int)Math.Round(16 * scale);
          SetWindowPos(Handle, new IntPtr(-1), info.pos.X - hot, info.pos.Y - hot, 0, 0, 0x1 | 0x10 | 0x40);
          last = info.pos;
        }
        shown = true;
      } else if (shown) { SetWindowPos(Handle, IntPtr.Zero, 0, 0, 0, 0, 0x1 | 0x2 | 0x4 | 0x10 | 0x80); shown = false; }
      int before = Environment.TickCount;
      if (DwmFlush() != 0 || Environment.TickCount == before) Thread.Sleep(4); // DwmFlush waits for the next frame.
    }
  }

  public static void Run(uint appPid, bool hideFromCapture) {
    var stop = new ManualResetEvent(false);
    new Thread(() => { while (Console.In.Read() >= 0) { } stop.Set(); }) { IsBackground = true }.Start();
    SetThreadDpiAwarenessContext(new IntPtr(-4));
    Restore(); // In case an earlier run was killed.
    float userScale = Convert.ToInt32(Microsoft.Win32.Registry.GetValue(@"HKEY_CURRENT_USER\Control Panel\Cursors", "CursorBaseSize", 32) ?? 32) / 32f / POINTER_SHRINK;
    using (var form = new ScreenPointer()) {
      var handle = form.Handle;
      if (hideFromCapture && !SetWindowDisplayAffinity(handle, 0x11)) throw new Exception("not hidden from capture: " + Marshal.GetLastWin32Error());
      foreach (int id in Ids) form.known[LoadCursor(IntPtr.Zero, new IntPtr(id))] = id;
      try {
        Console.Out.WriteLine("ready"); Console.Out.Flush();
        form.Loop(appPid, userScale, stop);
      } finally { Restore(); }
    }
  }
}
