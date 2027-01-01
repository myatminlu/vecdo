// The eyes and hands of the journey of a new user (run.mjs) on the desktop of Windows, outside the window of Vecdo, which
// is driven over its own debugging port: the windows of the installer and of dialogs, clicks, keys and pictures, the
// programs that run, and starting a program as another user. run.mjs compiles it with the C# compiler that every Windows
// has (Add-Type of Windows PowerShell), so it is written in C# 5. It answers in JSON, in UTF-8.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Management;
using System.Runtime.InteropServices;
using System.Security;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

public static class Desk {
  delegate bool EnumProc(IntPtr window, IntPtr data);
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc each, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc each, IntPtr data);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int most);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr w, StringBuilder l, uint flags, uint ms, out IntPtr result);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr w, string l, uint flags, uint ms, out IntPtr result);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr window);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
  [DllImport("user32.dll")] static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr more);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int left, int top, int width, int height, uint flags);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr window);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

  const uint WM_SETTEXT = 0x000C, WM_GETTEXT = 0x000D, WM_CLOSE = 0x0010, BM_CLICK = 0x00F5, ABORT_IF_HUNG = 2;
  // Neither its place nor its size changes.
  const uint SWP_STAYS = 0x0001 | 0x0002;
  static readonly IntPtr HWND_TOPMOST = new IntPtr(-1), HWND_NOTOPMOST = new IntPtr(-2);
  const byte ALT = 0x12;
  const uint KEY_UP = 0x0002;

  static string TextOf(IntPtr window) {
    var text = new StringBuilder(8192);
    IntPtr length;
    SendMessageTimeout(window, WM_GETTEXT, new IntPtr(text.Capacity), text, ABORT_IF_HUNG, 1000, out length);
    return text.ToString();
  }
  static string ClassOf(IntPtr window) {
    var text = new StringBuilder(256);
    GetClassName(window, text, text.Capacity);
    return text.ToString();
  }
  static int[] PlaceOf(IntPtr window) {
    Rect rect;
    GetWindowRect(window, out rect);
    return new[] { rect.Left, rect.Top, rect.Right - rect.Left, rect.Bottom - rect.Top };
  }

  // The windows that show, with what is in each.
  static object Windows() {
    var names = new Dictionary<uint, string>();
    foreach (var process in Process.GetProcesses()) names[(uint)process.Id] = process.ProcessName;
    var found = new List<object>();
    var front = GetForegroundWindow();
    EnumWindows((window, data) => {
      var place = PlaceOf(window);
      if (!IsWindowVisible(window) || place[2] < 2 || place[3] < 2) return true;
      uint process;
      GetWindowThreadProcessId(window, out process);
      var parts = new List<object>();
      EnumChildWindows(window, (child, more) => {
        if (IsWindowVisible(child) && parts.Count < 200)
          parts.Add(new { handle = child.ToInt64(), kind = ClassOf(child), text = TextOf(child), id = GetDlgCtrlID(child), enabled = IsWindowEnabled(child) });
        return true;
      }, IntPtr.Zero);
      string name;
      names.TryGetValue(process, out name);
      found.Add(new { handle = window.ToInt64(), pid = process, name, kind = ClassOf(window), title = TextOf(window), place, front = window == front, parts });
      return true;
    }, IntPtr.Zero);
    return found;
  }

  static void Save(int width, int height, string file, Action<Graphics> draw) {
    using (var bitmap = new Bitmap(width, height)) {
      using (var graphics = Graphics.FromImage(bitmap)) draw(graphics);
      bitmap.Save(file, ImageFormat.Png);
    }
  }

  // The programs that run, with their command lines, which Windows gives only of those of this user.
  static object Programs() {
    var found = new List<object>();
    using (var search = new ManagementObjectSearcher("SELECT ProcessId, ParentProcessId, Name, ExecutablePath, CommandLine FROM Win32_Process"))
      foreach (ManagementObject row in search.Get())
        found.Add(new { pid = Convert.ToInt64(row["ProcessId"]), parent = Convert.ToInt64(row["ParentProcessId"]), name = row["Name"], path = row["ExecutablePath"], line = row["CommandLine"] });
    return found;
  }

  [StructLayout(LayoutKind.Sequential)] struct Words { public ushort Length, Most; public IntPtr Text; }
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr process, int what, IntPtr into, int size, out int needed);
  const int COMMAND_LINE = 60, LINE_SIZE = 1 << 17;

  static string LineOf(Process process) {
    var into = Marshal.AllocHGlobal(LINE_SIZE);
    try {
      int needed;
      if (NtQueryInformationProcess(process.Handle, COMMAND_LINE, into, LINE_SIZE, out needed) != 0) return "";
      var words = (Words)Marshal.PtrToStructure(into, typeof(Words));
      return Marshal.PtrToStringUni(words.Text, words.Length / 2);
    } catch (Exception) { // over already, or a part of the browser that nobody may look into
      return "";
    } finally {
      Marshal.FreeHGlobal(into);
    }
  }

  class Seen { public int pid; public string name, line = ""; public long at; public int tries; }
  const int TRIES = 20;

  // The browsers that start within these milliseconds. A second one only hands its page to the first and ends at once, so
  // this looks all the time. Windows soon gives the number of one that has ended to another, so only those that ran at the
  // last look are known.
  static object Browsers(long ms) {
    var known = new Dictionary<int, Seen>();
    var found = new List<object>();
    var watch = Stopwatch.StartNew();
    for (var first = true; watch.ElapsedMilliseconds < ms; first = false, Thread.Sleep(5)) {
      var running = new Dictionary<int, Seen>();
      foreach (var name in new[] { "msedge", "chrome", "firefox" })
        foreach (var process in Process.GetProcessesByName(name))
          using (process) {
            Seen one;
            if (!known.TryGetValue(process.Id, out one)) {
              one = new Seen { pid = process.Id, name = name + ".exe", at = watch.ElapsedMilliseconds, tries = first ? TRIES : 0 };
              if (!first) found.Add(one);
            }
            if (one.line == "" && one.tries < TRIES) {
              one.tries++;
              one.line = LineOf(process);
            }
            running[process.Id] = one;
          }
      known = running;
    }
    return found;
  }

  // A program as another user, with their profile and the environment that Windows gives them, on this desktop. The
  // password comes in a variable of the environment, never on the command line.
  static int RunAs(string[] args) {
    var password = new SecureString();
    foreach (var letter in Environment.GetEnvironmentVariable("JOURNEY_PASSWORD") ?? "") password.AppendChar(letter);
    var start = new ProcessStartInfo(args[3], string.Join(" ", new List<string>(args).GetRange(4, args.Length - 4).ConvertAll(arg => "\"" + arg + "\"")));
    start.UserName = args[1];
    start.Domain = Environment.MachineName;
    start.Password = password;
    start.LoadUserProfile = true;
    start.UseShellExecute = false;
    start.WorkingDirectory = args[2];
    using (var process = Process.Start(start)) {
      process.WaitForExit();
      return process.ExitCode;
    }
  }

  [STAThread]
  public static int Main(string[] args) {
    Console.OutputEncoding = new UTF8Encoding(false);
    SetProcessDPIAware();
    object said = new { };
    var window = args.Length > 1 && args[0] != "run-as" && args[0] != "screen" ? new IntPtr(long.Parse(args[1])) : IntPtr.Zero;
    IntPtr result;
    switch (args[0]) {
      case "windows": said = Windows(); break;
      case "programs": said = Programs(); break;
      case "browsers": said = Browsers(long.Parse(args[1])); break;
      case "click": PostMessage(window, BM_CLICK, IntPtr.Zero, IntPtr.Zero); break;
      case "text": SendMessageTimeout(window, WM_SETTEXT, IntPtr.Zero, args[2], ABORT_IF_HUNG, 5000, out result); break;
      // Over all others and in use, as after a click on the taskbar. Windows lets a program take the front only after the
      // user pressed Alt. Without that the window lies over the others and nobody tells Chromium, which draws nothing
      // then for a minute and longer, as it happened on 2027-01-01.
      case "front":
        foreach (var after in new[] { HWND_TOPMOST, HWND_NOTOPMOST }) SetWindowPos(window, after, 0, 0, 0, 0, SWP_STAYS);
        foreach (var how in new uint[] { 0, KEY_UP }) keybd_event(ALT, 0, how, UIntPtr.Zero);
        Thread.Sleep(100);
        SetForegroundWindow(window);
        Thread.Sleep(100);
        said = new { front = GetForegroundWindow() == window };
        break;
      case "close": PostMessage(window, WM_CLOSE, IntPtr.Zero, IntPtr.Zero); break;
      case "keys":
        SetForegroundWindow(window);
        Thread.Sleep(300);
        SendKeys.SendWait(args[2]);
        said = new { front = GetForegroundWindow() == window };
        break;
      case "screen":
        var all = SystemInformation.VirtualScreen;
        Save(all.Width, all.Height, args[1], graphics => graphics.CopyFromScreen(all.Left, all.Top, 0, 0, all.Size));
        said = new { width = all.Width, height = all.Height };
        break;
      case "picture":
        var place = PlaceOf(window);
        Save(place[2], place[3], args[2], graphics => {
          var dc = graphics.GetHdc();
          PrintWindow(window, dc, 2);
          graphics.ReleaseHdc(dc);
        });
        break;
      case "run-as": return RunAs(args);
      default: throw new ArgumentException("desk.exe does not know " + args[0]);
    }
    Console.WriteLine(new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.Serialize(said));
    return 0;
  }
}
