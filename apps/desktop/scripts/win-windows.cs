// What the tests of the installer of Windows see and press (win-windows.mjs), as a small program of the .NET Framework
// that every Windows has: the windows that show, with their texts, buttons and bars, as JSON. It only looks and presses,
// and starts a program as another user of the computer of the test. C# 5, which is what the compiler of Windows knows.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

static class Windows {
  delegate bool Each(IntPtr window, IntPtr data);
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] struct Focus {
    public int Size, Flags; public IntPtr Active, Focused, Capture, Menu, Move, Caret; public Rect Place;
  }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Start {
    public int Size; public string Reserved, Desktop, Title; public int X, Y, Width, Height, Columns, Rows, Fill, Flags;
    public short Show, More; public IntPtr Data, In, Out, Error;
  }
  [StructLayout(LayoutKind.Sequential)] struct Started { public IntPtr Process, Thread; public int ProcessId, ThreadId; }
  [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, Each each, IntPtr data);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int most);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int most);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr w, StringBuilder l, uint flags, uint ms, out IntPtr result);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr result);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr window);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr window);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
  [DllImport("user32.dll")] static extern void keybd_event(byte key, byte scan, uint up, UIntPtr more);
  [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref Focus focus);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int which);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr window, int what);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint rights, bool inherit, uint process);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder name, ref int size);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcessWithLogonW(string user, string domain, string password, int logon, string program, StringBuilder line, int flags, IntPtr environment, string folder, ref Start start, out Started started);

  static string Kind(IntPtr window) {
    var text = new StringBuilder(256);
    GetClassName(window, text, text.Capacity);
    return text.ToString();
  }
  /** The title as Windows keeps it, also when the program is too busy to answer. */
  static string Title(IntPtr window) {
    var text = new StringBuilder(1024);
    GetWindowText(window, text, text.Capacity);
    return text.ToString();
  }
  static string Text(IntPtr window) {
    var text = new StringBuilder(4096);
    IntPtr result;
    SendMessageTimeout(window, 0x000D, new IntPtr(text.Capacity), text, 2, 300, out result);
    return text.ToString();
  }
  static int Ask(IntPtr window, uint message) {
    IntPtr result;
    SendMessageTimeout(window, message, IntPtr.Zero, IntPtr.Zero, 2, 300, out result);
    return (int)result.ToInt64();
  }
  static string Program(uint process) {
    var handle = OpenProcess(0x1000, false, process);
    if (handle == IntPtr.Zero) return "";
    var name = new StringBuilder(1024);
    var size = name.Capacity;
    QueryFullProcessImageName(handle, 0, name, ref size);
    CloseHandle(handle);
    return name.ToString();
  }
  /** The windows that show, and what is in those that are dialogs, like all of an installer. */
  static List<object> Shown() {
    var found = new List<object>();
    var front = GetForegroundWindow();
    EnumWindows((window, data) => {
      Rect place;
      if (!IsWindowVisible(window) || !GetWindowRect(window, out place) || place.Right <= place.Left || place.Bottom <= place.Top) return true;
      uint process;
      var thread = GetWindowThreadProcessId(window, out process);
      var kind = Kind(window);
      var one = new Dictionary<string, object> {
        { "handle", window.ToInt64() }, { "process", process }, { "program", Program(process) }, { "kind", kind },
        { "title", Title(window) }, { "front", window == front },
        { "place", new[] { place.Left, place.Top, place.Right, place.Bottom } },
      };
      if (kind == "#32770") {
        var focus = new Focus();
        focus.Size = Marshal.SizeOf(focus);
        GetGUIThreadInfo(thread, ref focus);
        var parts = new List<object>();
        EnumChildWindows(window, (child, more) => {
          Rect where;
          if (!IsWindowVisible(child) || !GetWindowRect(child, out where)) return true;
          var what = Kind(child);
          var part = new Dictionary<string, object> {
            { "handle", child.ToInt64() }, { "id", GetDlgCtrlID(child) }, { "kind", what }, { "text", Text(child) },
            { "enabled", IsWindowEnabled(child) }, { "focus", child == focus.Focused },
            { "place", new[] { where.Left, where.Top, where.Right, where.Bottom } },
          };
          if (what == "Button") part["checked"] = Ask(child, 0x00F0) == 1;
          if (what == "msctls_progress32") part["moves"] = (GetWindowLong(child, -16) & 8) != 0;
          parts.Add(part);
          return true;
        }, IntPtr.Zero);
        one["parts"] = parts;
      }
      found.Add(one);
      return true;
    }, IntPtr.Zero);
    return found;
  }
  /** A picture of the screen, or of one window, also when another is over it. */
  static void Picture(string file, IntPtr window) {
    var place = new Rect { Right = GetSystemMetrics(0), Bottom = GetSystemMetrics(1) };
    if (window != IntPtr.Zero) GetWindowRect(window, out place);
    using (var bitmap = new Bitmap(place.Right - place.Left, place.Bottom - place.Top)) {
      using (var graphics = Graphics.FromImage(bitmap)) {
        if (window == IntPtr.Zero) graphics.CopyFromScreen(0, 0, 0, 0, bitmap.Size);
        else {
          var dc = graphics.GetHdc();
          PrintWindow(window, dc, 2);
          graphics.ReleaseHdc(dc);
        }
      }
      bitmap.Save(file, ImageFormat.Png);
    }
  }
  static int Main(string[] args) {
    Console.OutputEncoding = new UTF8Encoding(false);
    var json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
    switch (args[0]) {
      case "list":
        Console.WriteLine(json.Serialize(Shown()));
        return 0;
      case "press":
        return PostMessage(new IntPtr(long.Parse(args[1])), 0x00F5, IntPtr.Zero, IntPtr.Zero) ? 0 : 1;
      case "quit":
        // Ctrl+Q, as a user presses it in the window in front. Windows lets a program change that one after a key.
        var target = new IntPtr(long.Parse(args[1]));
        for (var times = 0; times < 20 && GetForegroundWindow() != target; times++) {
          keybd_event(0x12, 0, 0, UIntPtr.Zero);
          keybd_event(0x12, 0, 2, UIntPtr.Zero);
          SetForegroundWindow(target);
          Thread.Sleep(250);
        }
        if (GetForegroundWindow() != target) return 1;
        keybd_event(0x11, 0, 0, UIntPtr.Zero);
        keybd_event(0x51, 0, 0, UIntPtr.Zero);
        keybd_event(0x51, 0, 2, UIntPtr.Zero);
        keybd_event(0x11, 0, 2, UIntPtr.Zero);
        return 0;
      case "picture":
        Picture(args[1], args.Length > 2 ? new IntPtr(long.Parse(args[2])) : IntPtr.Zero);
        return 0;
      case "watch":
        // Ten times a second, one line with what shows, until a file with the end .stop is there.
        using (var file = new StreamWriter(args[1], false, new UTF8Encoding(false)))
          while (!File.Exists(args[1] + ".stop")) {
            var at = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
            file.WriteLine(json.Serialize(new Dictionary<string, object> { { "at", at }, { "windows", Shown() } }));
            Thread.Sleep(80);
          }
        return 0;
      case "as":
        // As another user, with their own folders and environment, like after they signed in.
        var start = new Start();
        start.Size = Marshal.SizeOf(start);
        Started started;
        var line = new StringBuilder("\"" + args[2] + "\"" + (args.Length > 3 ? " " + args[3] : ""), 4096);
        if (!CreateProcessWithLogonW(args[1], ".", Environment.GetEnvironmentVariable("VECDO_TEST_PASSWORD"), 1, null, line, 0, IntPtr.Zero, "C:\\Users\\Public", ref start, out started))
          throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
        Console.WriteLine(started.ProcessId);
        return 0;
    }
    return 2;
  }
}
