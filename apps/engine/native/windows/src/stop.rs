//! A polite stop of a job. Windows has no signal that asks a program to end: `taskkill /F` and the end of a job end it
//! at once, and a git that is ended at once leaves its `index.lock`, after which nothing can be added, committed or
//! merged in that repository. What programs of the console do listen to is Ctrl+C, so `vecdo-windows stop <pid>` asks
//! the helper that runs a job to send that to every console of its job, and the helper ends the job for sure when it
//! has not ended by itself after `GRACE_MS`. Tried on Windows 11 (#241): Git for Windows takes its lock away on Ctrl+C,
//! also in the data guard, and leaves it when it is ended at once.
//!
//! Ctrl+C ends a program, not the script that started it, and a stop must never make a script skip a step and go on.
//! So two things are done before Ctrl+C is sent. The job starts no new program from then on. And the shells that go on
//! are held: they stand still until the job is ended, because what a shell does itself needs no new program, like
//! `del`, `rd` and `move` of `cmd.exe` or writing a file (all tried, #241):
//! - `cmd.exe` asks "Terminate batch job (Y/N)?", gets no answer and goes on with the next line. What it started hears
//!   Ctrl+C.
//! - The shells of Git for Windows, MSYS2 and Cygwin do not hear Ctrl+C without a terminal, and start a program of
//!   Windows so that it does not hear it either. So everything under such a shell is held with it, but a git: Windows
//!   keeps in the memory of a program whether it ignores Ctrl+C, and the helper turns that off for every git of its
//!   job before it sends Ctrl+C (`hears_again`). So a git that a script of `sh` or `bash` runs takes its lock away too,
//!   which is how an agent's CLI runs its commands in Git Bash.
//! - PowerShell ends its whole line, and stays.
//!
//! Held, not ended: a shell that is ended looks to the program that started it like a step that failed, and that one
//! would go on with its next step when it has not heard Ctrl+C yet, like PowerShell after `bash step.sh`. A shell that
//! stands still looks like a step that still runs, until Windows ends all of the job in one go, as it always did. The
//! helper waits for the programs that were asked, at most `GRACE_MS`, and not for those it holds: so a program that
//! waits for a shell it started, and does not end by Ctrl+C itself, takes the whole time. When nothing is held, it waits
//! until all of the job has ended by itself, also a helper of the data guard in it, which then ends as it should.
//!
//! Another program that runs a script and goes on after Ctrl+C still can, with what it does itself, until the job is
//! ended.
//!
//! A program that is started without a window has a console of its own, like the commands of an agent's CLI, and the
//! consoles are asked in rows, those of the programs that were started last first (`rows`). A program that is asked
//! often ends what it started at once, and Windows itself ends all that a program of Node.js started when that one
//! ends (the job of libuv): asked first, the one that started a git ended it before its console was reached, in 1 to 4
//! of 100 stops (#242). So what was started has a moment to end, `ROW_MS`, before the one that started it is asked.
//! That one stands still meanwhile, so that it does not see its program end and go on with a next step, and it runs
//! again when Ctrl+C is there for it (`heard`): let run at once after Ctrl+C was sent, it saw its program end first
//! in 110 of 120 stops, and after 30 ms in none of 120 (#242). With one console, as nearly always, nothing waits and
//! nothing stands still.
//!
//! The helper starts its program with a console of its own, without a window, and nothing leaves a job, so a console
//! in the job is shared only with the job. A program in the job can still attach itself to a console of another
//! program, like that of the engine: Ctrl+C is sent only to a console on which every program is of this job.

use std::collections::HashMap;
use std::ffi::{OsStr, c_void};
use std::mem::{size_of, zeroed};
use std::ptr::{addr_of, null, null_mut};
use std::time::{Duration, Instant};

use windows_sys::Wdk::System::Threading::{NtQueryInformationProcess, ProcessBasicInformation, ProcessWow64Information};
use windows_sys::Win32::Foundation::{
    CloseHandle, ERROR_ALREADY_EXISTS, FALSE, FILETIME, GetLastError, HANDLE, INVALID_HANDLE_VALUE, NTSTATUS, TRUE,
    WAIT_OBJECT_0,
};
use windows_sys::Win32::System::Diagnostics::Debug::{ReadProcessMemory, WriteProcessMemory};
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
};
use windows_sys::Win32::System::Console::{
    AttachConsole, CTRL_BREAK_EVENT, CTRL_C_EVENT, FreeConsole, GenerateConsoleCtrlEvent, GetConsoleProcessList,
    SetConsoleCtrlHandler,
};
use windows_sys::Win32::System::JobObjects::{
    IsProcessInJob, JOB_OBJECT_LIMIT_ACTIVE_PROCESS, JOBOBJECT_BASIC_PROCESS_ID_LIST,
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectBasicProcessIdList, JobObjectExtendedLimitInformation,
    QueryInformationJobObject, SetInformationJobObject,
};
use windows_sys::Win32::System::WindowsProgramming::QueryProcessCycleTime;
use windows_sys::Win32::System::Threading::{
    CreateEventW, EVENT_MODIFY_STATE, GetCurrentProcess, GetCurrentProcessId, GetProcessTimes, INFINITE, OpenEventW,
    OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_INFORMATION, PROCESS_QUERY_LIMITED_INFORMATION,
    PROCESS_SUSPEND_RESUME, PROCESS_TERMINATE, PROCESS_VM_OPERATION, PROCESS_VM_READ, PROCESS_VM_WRITE,
    QueryFullProcessImageNameW, SetEvent, Sleep, TerminateProcess, WaitForMultipleObjects,
};
use windows_sys::core::BOOL;

use crate::holders::BasicInformation;

// Makes every thread of a process stand still, in one call. windows-sys does not have it. A thread that another
// program starts in it later still runs, like the one of Windows for Ctrl+C, which the shells answer as they always
// do, or the one with which a git ends the shell that it started: after Ctrl+C, so that is no step that goes on.
#[link(name = "ntdll", kind = "raw-dylib")]
unsafe extern "system" {
    fn NtSuspendProcess(process: HANDLE) -> NTSTATUS;
    fn NtResumeProcess(process: HANDLE) -> NTSTATUS;
}

/// How long a job has to end by itself after it was asked to. The engine waits a moment longer before it ends the
/// helper itself (`JOB_STOP_MS` in windows-helper.ts).
const GRACE_MS: u64 = 2_000;
/// How long the programs on the consoles that were asked have to end before the consoles of the programs that started
/// them are asked, when there are two rows of consoles; with more rows less each, so that the last row is asked after
/// `ROWS_MS` at the latest.
const ROW_MS: u64 = 400;
const ROWS_MS: u64 = 1_200;
/// How long a program that stands still has, at least and at most, until Ctrl+C that was sent to it is there (`heard`).
const HEARD_MS: u64 = 30;
const HEARD_MOST_MS: u64 = 150;
/// The most programs of a job, and of a console, that are looked at.
const MOST: usize = 4_096;

/// What a program of a job is for a stop, by the name of its file.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Kind {
    /// `cmd.exe`, which goes on with the next line of a batch file after Ctrl+C. What it started hears Ctrl+C.
    Cmd,
    /// A shell of Git for Windows, MSYS2 or Cygwin, which does not hear Ctrl+C without a terminal, and under which
    /// nothing does.
    DeafShell,
    /// `git.exe`, which takes its locks away when it hears Ctrl+C, and is made to hear it wherever it runs.
    Git,
    /// `conhost.exe`, the console of programs, which Windows starts with them and which ends with the last of them.
    Console,
    /// This helper once more, around the data guard: it stays through Ctrl+C and ends with what it guards.
    Helper,
    Other,
}

/// What a program is, by the whole path of its file, whatever its folder and its capitals. `helper` is the path of
/// this helper.
fn kind_of(path: &str, helper: &str) -> Kind {
    if !helper.is_empty() && path.to_lowercase() == helper.to_lowercase() {
        return Kind::Helper;
    }
    match path.rsplit(['\\', '/']).next().unwrap_or(path).to_lowercase().as_str() {
        "cmd.exe" => Kind::Cmd,
        "sh.exe" | "bash.exe" | "dash.exe" | "zsh.exe" => Kind::DeafShell,
        "git.exe" => Kind::Git,
        "conhost.exe" => Kind::Console,
        _ => Kind::Other,
    }
}

/// A program of a job: its number, the number of the one that started it, when it started, and what it is.
#[derive(Clone, Copy)]
struct Program {
    pid: u32,
    parent: u32,
    started: u64,
    kind: Kind,
}

/// The numbers of the programs of a job that are held when it is asked to stop, those that started others first:
/// `cmd.exe` itself, and a deaf shell with all that it started, and that started. Never a console, on which a program
/// that is asked may sit, and which the helper has to reach, and never a git, which is asked wherever it runs. A
/// program counts as started by another only when that one is of the job and older, because Windows gives the number
/// of a program that has ended to a new one.
fn held(programs: &[Program]) -> Vec<u32> {
    let by_pid: HashMap<u32, &Program> = programs.iter().map(|program| (program.pid, program)).collect();
    let under_a_deaf_shell = |program: &Program| {
        let mut at = program;
        // Never more steps than there are programs, also when the numbers go in a circle.
        for _ in 0..programs.len() {
            if at.kind == Kind::DeafShell {
                return true;
            }
            match by_pid.get(&at.parent) {
                Some(parent) if parent.pid != at.pid && parent.started <= at.started => at = parent,
                _ => return false,
            }
        }
        false
    };
    let mut held: Vec<&Program> = programs
        .iter()
        .filter(|program| !matches!(program.kind, Kind::Console | Kind::Git))
        .filter(|program| program.kind == Kind::Cmd || under_a_deaf_shell(program))
        .collect();
    held.sort_by_key(|program| program.started);
    held.iter().map(|program| program.pid).collect()
}

/// The numbers of the programs of a job whose end the helper waits for after it asked, when it holds some: those that
/// it does not hold, but a console and a helper of the data guard, which end by themselves only after the programs
/// they are for, of which one stands still.
fn awaited(programs: &[Program]) -> Vec<u32> {
    let held = held(programs);
    programs
        .iter()
        .filter(|program| !held.contains(&program.pid) && !matches!(program.kind, Kind::Console | Kind::Helper))
        .map(|program| program.pid)
        .collect()
}

/// How many programs of the job started one another down to this one: 0 for the first, and for one that is not known.
fn depth(programs: &[Program], pid: u32) -> usize {
    let by_pid: HashMap<u32, &Program> = programs.iter().map(|program| (program.pid, program)).collect();
    let Some(mut at) = by_pid.get(&pid).copied() else { return 0 };
    let mut steps = 0;
    // Never more steps than there are programs, also when the numbers go in a circle.
    while steps < programs.len() {
        match by_pid.get(&at.parent) {
            Some(parent) if parent.pid != at.pid && parent.started <= at.started => at = parent,
            _ => break,
        }
        steps += 1;
    }
    steps
}

/// The order in which the consoles of a job are asked, each given by the numbers of the programs on it: in rows, the
/// consoles of the programs that were started last first, and the console of a program that started them after
/// theirs. A console counts by the program on it that was started first. So a program is asked, and has time to end,
/// before the one that started it is, which may end it at once when it is asked itself, like a program of Node.js,
/// whose own job ends all it started when it ends.
fn rows(programs: &[Program], consoles: &[Vec<u32>]) -> Vec<Vec<usize>> {
    let first = |console: &Vec<u32>| console.iter().map(|pid| depth(programs, *pid)).min().unwrap_or(0);
    let mut depths: Vec<usize> = consoles.iter().map(first).collect();
    let of_console = depths.clone();
    depths.sort_unstable_by(|one, other| other.cmp(one));
    depths.dedup();
    let row = |depth: &usize| (0..consoles.len()).filter(|console| of_console[*console] == *depth).collect();
    depths.iter().map(row).collect()
}

/// How long a row of consoles has to end before the next one is asked.
fn row_ms(rows: usize) -> u64 {
    if rows < 2 { 0 } else { ROW_MS.min(ROWS_MS / (rows as u64 - 1)) }
}

/// When a process started, which tells it from every other one that had or will have its number.
unsafe fn started(process: HANDLE) -> Option<u64> {
    unsafe {
        let mut created: FILETIME = zeroed();
        let mut other: [FILETIME; 3] = zeroed();
        if GetProcessTimes(process, &mut created, &mut other[0], &mut other[1], &mut other[2]) == FALSE {
            return None;
        }
        Some(((created.dwHighDateTime as u64) << 32) | created.dwLowDateTime as u64)
    }
}

/// The name of the event that asks the helper with this number, started then, to stop. Nobody can make it before the
/// helper does, because nobody knows when a helper will start, and it is of this login session only.
fn name(pid: u32, started: u64) -> Vec<u16> {
    crate::wide(OsStr::new(&format!("Local\\vecdo-stop-{pid}-{started}")))
}

/// The event that asks this helper to stop its job, `null` when it could not be made, or was there already, made by
/// someone else: then the job can only be ended at once, as the engine does when `stop` fails.
pub fn listen() -> HANDLE {
    unsafe {
        let Some(started) = started(GetCurrentProcess()) else { return null_mut() };
        let event = CreateEventW(null(), TRUE, FALSE, name(GetCurrentProcessId(), started).as_ptr());
        if !event.is_null() && GetLastError() == ERROR_ALREADY_EXISTS {
            CloseHandle(event);
            return null_mut();
        }
        event
    }
}

/// `vecdo-windows stop <pid>`: asks the helper with that number to stop its job. Ends with 1 when it is no helper that
/// listens, like one that has ended, whose number another program may have by now.
pub fn ask(pid: &str) -> ! {
    let Ok(pid) = pid.parse::<u32>() else { crate::fail("Usage: vecdo-windows stop <pid>") };
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
        if process.is_null() {
            crate::fail("It does not run");
        }
        let Some(started) = started(process) else { crate::fail("It does not say when it started") };
        let event = OpenEventW(EVENT_MODIFY_STATE, FALSE, name(pid, started).as_ptr());
        if event.is_null() || SetEvent(event) == FALSE {
            crate::fail("It is no helper that can be asked to stop");
        }
    }
    std::process::exit(0)
}

/// Makes Ctrl+C reach what this helper starts. A program inherits whether it ignores Ctrl+C, and the engine may ignore
/// it, like every program that was started in a process group of its own, as the engine is by `vecdo`: a git under
/// such an engine left its lock without this (#241).
pub fn heard_by_programs() {
    unsafe {
        SetConsoleCtrlHandler(None, FALSE);
    }
}

unsafe extern "system" fn stay(kind: u32) -> BOOL {
    if kind == CTRL_C_EVENT || kind == CTRL_BREAK_EVENT { TRUE } else { FALSE }
}

/// Keeps this helper running when Ctrl+C comes to its console: the helper of the data guard is itself in the job of
/// another helper, which sends it there, and what it guards would end with it at once. Only this helper: what it starts
/// hears Ctrl+C as ever.
pub fn stay_through() {
    unsafe {
        SetConsoleCtrlHandler(Some(stay), TRUE);
    }
}

/// Waits until `process` ends or the helper is asked to stop. Whether it was asked.
pub unsafe fn asked_before_end(process: HANDLE, asked: HANDLE) -> bool {
    unsafe {
        let handles = [process, asked];
        let count = if asked.is_null() { 1 } else { 2 };
        WaitForMultipleObjects(count, handles.as_ptr(), FALSE, INFINITE) == WAIT_OBJECT_0 + 1
    }
}

/// The numbers of the programs in the job, none when Windows does not say, so that the job is then ended at once.
unsafe fn members(job: HANDLE) -> Vec<u32> {
    unsafe {
        // Two counts, then the numbers.
        let mut space = vec![0u64; MOST + 1];
        let list = space.as_mut_ptr() as *mut JOBOBJECT_BASIC_PROCESS_ID_LIST;
        let size = (space.len() * size_of::<u64>()) as u32;
        // Also when it says that there are more than fit: then it has given those that do.
        QueryInformationJobObject(job, JobObjectBasicProcessIdList, list as *mut _, size, null_mut());
        let count = ((*list).NumberOfProcessIdsInList as usize).min(MOST);
        let first = addr_of!((*list).ProcessIdList) as *const usize;
        std::slice::from_raw_parts(first, count).iter().map(|&pid| pid as u32).collect()
    }
}

/// The numbers of the programs on the console of this helper, `None` when Windows does not say.
unsafe fn on_console() -> Option<Vec<u32>> {
    unsafe {
        let mut pids = vec![0u32; MOST];
        let count = GetConsoleProcessList(pids.as_mut_ptr(), pids.len() as u32) as usize;
        if count == 0 || count > pids.len() {
            return None;
        }
        pids.truncate(count);
        Some(pids)
    }
}

/// From now on the job starts no new program: one more than the one that may run is ended by Windows as it starts.
/// The limits that the job has stay as they are.
unsafe fn no_new_programs(job: HANDLE) {
    unsafe {
        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = zeroed();
        let size = size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32;
        let class = JobObjectExtendedLimitInformation;
        if QueryInformationJobObject(job, class, &mut limits as *mut _ as *mut _, size, null_mut()) == FALSE {
            return;
        }
        limits.BasicLimitInformation.LimitFlags |= JOB_OBJECT_LIMIT_ACTIVE_PROCESS;
        limits.BasicLimitInformation.ActiveProcessLimit = 1;
        SetInformationJobObject(job, class, &limits as *const _ as *const _, size);
    }
}

/// Every program of this computer with the one that started it, by their numbers.
unsafe fn parents() -> HashMap<u32, u32> {
    unsafe {
        let mut found = HashMap::new();
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            return found;
        }
        let mut entry: PROCESSENTRY32W = zeroed();
        entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;
        let mut more = Process32FirstW(snapshot, &mut entry);
        while more != FALSE {
            found.insert(entry.th32ProcessID, entry.th32ParentProcessID);
            more = Process32NextW(snapshot, &mut entry);
        }
        CloseHandle(snapshot);
        found
    }
}

/// The whole path of the file of a program.
unsafe fn path_of(process: HANDLE) -> Option<String> {
    unsafe {
        let mut path = vec![0u16; 32_768];
        let mut length = path.len() as u32;
        if QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, path.as_mut_ptr(), &mut length) == FALSE {
            return None;
        }
        Some(String::from_utf16_lossy(&path[..length as usize]))
    }
}

/// Whether a program ignores Ctrl+C: the first bit of the `ConsoleFlags` of its process parameters, which
/// `SetConsoleCtrlHandler(NULL, TRUE)` sets, which a program inherits, and with which Windows starts a program in a
/// process group of its own.
const IGNORES_CTRL_C: u32 = 1;

fn peek<T: Copy>(process: HANDLE, address: usize) -> Option<T> {
    let mut value: T = unsafe { zeroed() };
    let mut done = 0usize;
    let size = size_of::<T>();
    let read = unsafe { ReadProcessMemory(process, address as *const c_void, &mut value as *mut T as *mut c_void, size, &mut done) };
    (read != FALSE && done == size).then_some(value)
}

/// Where in the memory of a program its `ConsoleFlags` are, of a 32-bit program those of its 32-bit half, which is the
/// one that hears Ctrl+C.
unsafe fn console_flags_of(process: HANDLE) -> Option<usize> {
    unsafe {
        let mut peb32: usize = 0;
        let size = size_of::<usize>() as u32;
        let status =
            NtQueryInformationProcess(process, ProcessWow64Information, &mut peb32 as *mut usize as *mut c_void, size, null_mut());
        if status >= 0 && peb32 != 0 {
            // PEB32.ProcessParameters at 0x10; RTL_USER_PROCESS_PARAMETERS32.ConsoleFlags at 0x14.
            let parameters = peek::<u32>(process, peb32 + 0x10)? as usize;
            return (parameters != 0).then_some(parameters + 0x14);
        }
        let mut basic: BasicInformation = zeroed();
        let size = size_of::<BasicInformation>() as u32;
        let status = NtQueryInformationProcess(
            process,
            ProcessBasicInformation,
            &mut basic as *mut BasicInformation as *mut c_void,
            size,
            null_mut(),
        );
        if status < 0 || basic.peb == 0 {
            return None;
        }
        // PEB.ProcessParameters at 0x20; RTL_USER_PROCESS_PARAMETERS.ConsoleFlags at 0x18.
        let parameters = peek::<u64>(process, basic.peb + 0x20)? as usize;
        (parameters != 0).then_some(parameters + 0x18)
    }
}

/// Makes a git of the job hear Ctrl+C when it ignores it, like one that a shell of Git for Windows started: without
/// it, such a git is ended with its lock. Only that one bit, in the memory of the git itself, and only of a program
/// that is in the job now.
unsafe fn hears_again(pid: u32, job: HANDLE) {
    unsafe {
        let rights = PROCESS_QUERY_INFORMATION | PROCESS_VM_OPERATION | PROCESS_VM_READ | PROCESS_VM_WRITE;
        let process = OpenProcess(rights, FALSE, pid);
        if process.is_null() {
            return;
        }
        let mut ours: BOOL = FALSE;
        if IsProcessInJob(process, job, &mut ours) != FALSE
            && ours != FALSE
            && let Some(at) = console_flags_of(process)
            && let Some(flags) = peek::<u32>(process, at)
            && flags & IGNORES_CTRL_C != 0
        {
            let hears = flags & !IGNORES_CTRL_C;
            let from = &hears as *const u32 as *const c_void;
            WriteProcessMemory(process, at as *const c_void, from, size_of::<u32>(), null_mut());
        }
        CloseHandle(process);
    }
}

/// What a stop knows of its job: the programs it could open, with their handles in the same order, the numbers of all
/// of them, of those it holds until the job ends, and of those whose end it waits for.
struct Stopping {
    programs: Vec<Program>,
    handles: Vec<usize>,
    all: Vec<u32>,
    held: Vec<u32>,
    awaited: Vec<u32>,
}

/// Holds the shells of the job, and what does not hear Ctrl+C under them (`held`), so that no script goes on when its
/// program has ended by Ctrl+C: they stand still until the job is ended. And makes every git of the job hear Ctrl+C.
/// One that cannot be held is ended at once, as every program was before. Only a program that is in the job now:
/// Windows may have given the number of one that has ended to another. Those whose end is waited for are `awaited`,
/// with those of which Windows says nothing.
unsafe fn hold_shells(job: HANDLE) -> Stopping {
    unsafe {
        let parents = parents();
        let helper = path_of(GetCurrentProcess()).unwrap_or_default();
        let rights = PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SUSPEND_RESUME | PROCESS_TERMINATE;
        let mut programs: Vec<Program> = Vec::new();
        let mut handles: Vec<usize> = Vec::new();
        let mut unknown: Vec<u32> = Vec::new();
        let mut all: Vec<u32> = Vec::new();
        for pid in members(job) {
            let process = OpenProcess(rights, FALSE, pid);
            if process.is_null() {
                unknown.push(pid); // it has ended, or Windows does not let this helper near it
                all.push(pid);
                continue;
            }
            let mut ours: BOOL = FALSE;
            if IsProcessInJob(process, job, &mut ours) == FALSE || ours == FALSE {
                CloseHandle(process); // another program has the number by now
                continue;
            }
            all.push(pid);
            match (path_of(process), started(process)) {
                (Some(path), Some(started)) => {
                    let parent = parents.get(&pid).copied().unwrap_or(0);
                    programs.push(Program { pid, parent, started, kind: kind_of(&path, &helper) });
                    handles.push(process as usize);
                }
                _ => {
                    unknown.push(pid);
                    CloseHandle(process);
                }
            }
        }
        for program in programs.iter().filter(|program| program.kind == Kind::Git) {
            hears_again(program.pid, job);
        }
        // The one that started another first, so that none sees the other stand still and does something about it.
        let held = held(&programs);
        for pid in &held {
            let found = programs.iter().position(|program| program.pid == *pid);
            if let Some(at) = found
                && NtSuspendProcess(handles[at] as HANDLE) < 0
            {
                TerminateProcess(handles[at] as HANDLE, 1);
            }
        }
        let mut awaited = awaited(&programs);
        awaited.extend(unknown);
        Stopping { programs, handles, all, held, awaited }
    }
}

/// Puts this helper on the console of a program for a moment, and tells which programs are on it. `None` when it has
/// none, like a program with windows, or has ended.
unsafe fn console_of(pid: u32) -> Option<Vec<u32>> {
    unsafe {
        // Never the console that this helper started on, which may be that of the engine.
        FreeConsole();
        if AttachConsole(pid) == FALSE {
            return None;
        }
        // This helper is on the console while it sends, and must not end by what it sends.
        SetConsoleCtrlHandler(None, TRUE);
        on_console()
    }
}

/// Waits until none of these programs is in the job any more, at most so long.
unsafe fn ended_within(job: HANDLE, pids: &[u32], most: Duration) {
    unsafe {
        let since = Instant::now();
        while since.elapsed() < most {
            let still = members(job);
            if !pids.iter().any(|pid| still.contains(pid)) {
                return;
            }
            Sleep(5);
        }
    }
}

/// How long a program has run so far, in cycles of the processor.
unsafe fn cycles(process: HANDLE) -> Option<u64> {
    unsafe {
        let mut cycles = 0u64;
        (QueryProcessCycleTime(process, &mut cycles) != FALSE).then_some(cycles)
    }
}

/// Waits until Ctrl+C is there for programs that stand still, to which it was just sent: Windows tells a program of
/// Ctrl+C on a thread that it starts in it, a moment after it was sent, and that thread runs also in a program that
/// stands still. So each of them has run a little since `before`, and no more for a moment. At least `HEARD_MS`, with
/// which it was there in 240 of 240 stops (#242), and at most `HEARD_MOST_MS`, for a program that ignores Ctrl+C,
/// in which no such thread starts.
unsafe fn heard(standing: &[HANDLE], before: &[Option<u64>]) {
    unsafe {
        let since = Instant::now();
        let mut last: Vec<Option<u64>> = before.to_vec();
        while since.elapsed() < Duration::from_millis(HEARD_MOST_MS) {
            Sleep(10);
            let now: Vec<Option<u64>> = standing.iter().map(|process| cycles(*process)).collect();
            let ran = |at: usize| matches!((before[at], now[at]), (Some(before), Some(now)) if now > before);
            let all = (0..standing.len()).all(|at| ran(at) && now[at] == last[at]);
            if all && since.elapsed() >= Duration::from_millis(HEARD_MS) {
                return;
            }
            last = now;
        }
    }
}

/// Sends Ctrl+C to every console of the job, once each, by attaching this helper to it for a moment. The consoles of
/// the programs that were started last are asked first (`rows`), and have a moment to end before the console of the
/// program that started them is asked. Until its own console is asked, such a program stands still, so that it does
/// not see its program end and go on with its next step, and it runs again when Ctrl+C is there for it.
unsafe fn interrupt(job: HANDLE, stopping: Stopping) {
    unsafe {
        let Stopping { programs, handles, all, held, .. } = stopping;
        let me = GetCurrentProcessId();
        let kind = |pid: u32| programs.iter().find(|program| program.pid == pid).map(|program| program.kind);
        // Which consoles there are, each with the programs on it. A console itself sits on none.
        let mut consoles: Vec<Vec<u32>> = Vec::new();
        let mut seen: Vec<u32> = Vec::new();
        for pid in all {
            if seen.contains(&pid) || kind(pid) == Some(Kind::Console) {
                continue;
            }
            if let Some(there) = console_of(pid) {
                seen.extend(&there);
                consoles.push(there.into_iter().filter(|other| *other != me).collect());
            }
        }
        FreeConsole();
        let rows = rows(&programs, &consoles);
        // The programs on the consoles that are asked later stand still until then: but those that are held anyway,
        // and a helper of the data guard, which stays through Ctrl+C. The one that started another first.
        let mut later: Vec<usize> = rows
            .iter()
            .skip(1)
            .flatten()
            .flat_map(|console| consoles[*console].iter())
            .filter(|pid| !held.contains(pid) && kind(**pid) != Some(Kind::Helper))
            .filter_map(|pid| programs.iter().position(|program| program.pid == *pid))
            .collect();
        later.sort_by_key(|at| programs[*at].started);
        later.dedup();
        let mut still: Vec<u32> = Vec::new();
        for at in later {
            if NtSuspendProcess(handles[at] as HANDLE) >= 0 {
                still.push(programs[at].pid);
            }
        }
        let pause = Duration::from_millis(row_ms(rows.len()));
        let mut told: Vec<u32> = Vec::new();
        let mut asked: Vec<u32> = Vec::new();
        for (index, row) in rows.iter().enumerate() {
            for console in row {
                let on_it = &consoles[*console];
                // Those of it that stand still, and how long each has run so far.
                let standing: Vec<HANDLE> = on_it
                    .iter()
                    .filter(|pid| still.contains(pid))
                    .filter_map(|pid| programs.iter().position(|program| program.pid == *pid))
                    .map(|at| handles[at] as HANDLE)
                    .collect();
                let before: Vec<Option<u64>> = standing.iter().map(|process| cycles(*process)).collect();
                let mut sent = false;
                // By any program of it that still runs.
                if let Some(there) = on_it.iter().find_map(|pid| console_of(*pid)) {
                    // A console that was asked already, on which this program was not seen then: a second Ctrl+C
                    // would end a git while it takes its lock away.
                    let again = there.iter().any(|other| *other != me && told.contains(other));
                    // Never a console with a program that is not of this job, like that of the engine.
                    let ours = members(job);
                    if !again && there.iter().all(|other| *other == me || ours.contains(other)) {
                        sent = GenerateConsoleCtrlEvent(CTRL_C_EVENT, 0) != FALSE;
                    }
                    told.extend(there);
                }
                // They run again when Ctrl+C is there for them, and not before, whether it was sent or not.
                if sent && !standing.is_empty() {
                    heard(&standing, &before);
                }
                for process in standing {
                    NtResumeProcess(process);
                }
                let waited = |pid: &&u32| !held.contains(pid) && !matches!(kind(**pid), Some(Kind::Console | Kind::Helper));
                asked.extend(on_it.iter().filter(waited));
            }
            FreeConsole();
            if index + 1 < rows.len() {
                ended_within(job, &asked, pause);
            }
        }
    }
}

/// Asks all of the job to end, and waits until what was asked has, at most `GRACE_MS`. The helper then closes the job,
/// which ends for sure and in one go what still runs, like a program that does not listen and the shells that are held.
pub unsafe fn politely(job: HANDLE) {
    unsafe {
        let asked = Instant::now();
        no_new_programs(job);
        // Before Ctrl+C, so that no shell goes on when its program ends by it, and nothing ends before Ctrl+C but by
        // itself, so that no program sees a step end that the stop ended.
        let stopping = hold_shells(job);
        let holds = !stopping.held.is_empty();
        let awaited = stopping.awaited.clone();
        // On a thread of its own, so that a console that does not answer cannot keep the job from being ended.
        let sent = job as usize;
        std::thread::spawn(move || interrupt(sent as HANDLE, stopping));
        // No new program starts in the job, so a number that is still in it is the program that had it.
        while asked.elapsed() < Duration::from_millis(GRACE_MS) {
            let still = members(job);
            let ended = if holds { !awaited.iter().any(|pid| still.contains(pid)) } else { still.is_empty() };
            if ended {
                break;
            }
            Sleep(20);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HELPER: &str = "C:\\Program Files\\Vecdo\\resources\\vecdo-windows.exe";

    #[test]
    fn a_program_is_known_by_the_name_of_its_file() {
        let kind = |path: &str| kind_of(path, HELPER);
        assert_eq!(kind("C:\\Windows\\System32\\cmd.exe"), Kind::Cmd);
        assert_eq!(kind("C:\\WINDOWS\\system32\\CMD.EXE"), Kind::Cmd);
        assert_eq!(kind("C:\\Program Files\\Git\\usr\\bin\\sh.exe"), Kind::DeafShell);
        assert_eq!(kind("C:/Program Files/Git/bin/bash.exe"), Kind::DeafShell);
        assert_eq!(kind("C:\\Windows\\System32\\conhost.exe"), Kind::Console);
        assert_eq!(kind("C:\\Program Files\\Git\\mingw64\\bin\\git.exe"), Kind::Git);
        assert_eq!(kind("C:\\Program Files\\Git\\cmd\\GIT.EXE"), Kind::Git);
        assert_eq!(kind("C:\\Program Files\\Git\\mingw64\\libexec\\git-core\\git-remote-https.exe"), Kind::Other);
        assert_eq!(kind("C:\\Program Files\\PowerShell\\7\\pwsh.exe"), Kind::Other);
        assert_eq!(kind("C:\\tools\\notcmd.exe"), Kind::Other);
        assert_eq!(kind("C:\\tools\\cmd.exe.bak"), Kind::Other);
        // This helper by its whole path, not by its name: another file with the name is a program like any other.
        assert_eq!(kind("c:\\program files\\vecdo\\resources\\VECDO-WINDOWS.EXE"), Kind::Helper);
        assert_eq!(kind("C:\\Users\\me\\vecdo-windows.exe"), Kind::Other);
        assert_eq!(kind_of("C:\\Windows\\System32\\cmd.exe", ""), Kind::Cmd);
    }

    fn program(pid: u32, parent: u32, started: u64, kind: Kind) -> Program {
        Program { pid, parent, started, kind }
    }

    #[test]
    fn cmd_is_held_alone_and_what_it_started_is_asked_and_waited_for() {
        // cmd.exe runs a batch file with a git in it, on a console.
        let job = [
            program(10, 1, 100, Kind::Cmd),
            program(12, 10, 100, Kind::Console),
            program(11, 10, 101, Kind::Other),
        ];
        assert_eq!(held(&job), vec![10]);
        assert_eq!(awaited(&job), vec![11]);
    }

    #[test]
    fn a_deaf_shell_is_held_with_all_under_it_and_what_started_it_is_asked_and_waited_for() {
        // PowerShell runs a git, whose filter runs in sh, which runs sleep and a git of its own. They are held in the
        // order in which they started, whatever the order in which Windows names them.
        let job = [
            program(24, 23, 104, Kind::Other),
            program(20, 1, 100, Kind::Other),
            program(21, 20, 101, Kind::Other),
            program(23, 22, 103, Kind::Other),
            program(22, 21, 102, Kind::DeafShell),
        ];
        assert_eq!(held(&job), vec![22, 23, 24]);
        assert_eq!(awaited(&job), vec![20, 21]);
    }

    #[test]
    fn a_git_under_a_deaf_shell_is_asked_and_waited_for_and_what_it_started_is_held() {
        // An agent's CLI runs bash, which runs a git, which runs a hook in sh and a program of its own.
        let job = [
            program(60, 1, 100, Kind::Other),
            program(61, 60, 101, Kind::DeafShell),
            program(62, 61, 102, Kind::Git),
            program(63, 62, 103, Kind::DeafShell),
            program(64, 62, 104, Kind::Other),
            program(65, 62, 105, Kind::Git),
        ];
        assert_eq!(held(&job), vec![61, 63, 64]);
        assert_eq!(awaited(&job), vec![60, 62, 65]);
    }

    #[test]
    fn a_console_is_never_held_and_never_waited_for_nor_a_helper_of_the_guard() {
        // A helper runs the data guard, in which a git runs in sh, which got a console of its own.
        let job = [
            program(50, 1, 100, Kind::Helper),
            program(51, 50, 101, Kind::Console),
            program(52, 50, 102, Kind::Other),
            program(53, 52, 103, Kind::DeafShell),
            program(54, 53, 104, Kind::Console),
            program(55, 53, 105, Kind::Other),
        ];
        assert_eq!(held(&job), vec![53, 55]);
        assert_eq!(awaited(&job), vec![52]);
    }

    #[test]
    fn a_number_that_an_older_shell_had_makes_nothing_its_child() {
        // The program 31 says that 30 started it, but this 30 is younger: Windows gave the number to a new shell.
        let job = [program(30, 1, 200, Kind::DeafShell), program(31, 30, 100, Kind::Other)];
        assert_eq!(held(&job), vec![30]);
        assert_eq!(awaited(&job), vec![31]);
        // And numbers that go in a circle end the search.
        let circle = [program(40, 41, 100, Kind::Other), program(41, 40, 100, Kind::Other)];
        assert_eq!(held(&circle), Vec::<u32>::new());
        assert_eq!(awaited(&circle), vec![40, 41]);
    }
    #[test]
    fn a_console_is_asked_before_the_one_of_the_program_that_started_its_programs() {
        // An agent's CLI on its console, a command of it on a console of its own with a git under it, and another
        // command on a third console, which started one more on a fourth.
        let job = [
            program(70, 1, 100, Kind::Other),
            program(71, 70, 101, Kind::Other),
            program(72, 71, 102, Kind::Git),
            program(73, 70, 103, Kind::Other),
            program(74, 73, 104, Kind::Other),
        ];
        assert_eq!(depth(&job, 70), 0);
        assert_eq!(depth(&job, 72), 2);
        assert_eq!(depth(&job, 999), 0);
        let consoles = vec![vec![70], vec![71, 72], vec![73], vec![74]];
        assert_eq!(rows(&job, &consoles), vec![vec![3], vec![1, 2], vec![0]]);
        // On one console all are asked together, as by Ctrl+C in a terminal.
        assert_eq!(rows(&job, &[vec![70, 71, 72, 73, 74]]), vec![vec![0]]);
        assert_eq!(rows(&job, &[]), Vec::<Vec<usize>>::new());
        // A number that an older program had makes nothing its child, and numbers in a circle end the search.
        let reused = [program(80, 1, 200, Kind::Other), program(81, 80, 100, Kind::Other)];
        assert_eq!(depth(&reused, 81), 0);
        let circle = [program(90, 91, 100, Kind::Other), program(91, 90, 100, Kind::Other)];
        assert!(depth(&circle, 90) <= circle.len());
    }

    #[test]
    fn the_rows_of_consoles_leave_time_for_the_last_one() {
        assert_eq!(row_ms(0), 0);
        assert_eq!(row_ms(1), 0);
        assert_eq!(row_ms(2), 400);
        assert_eq!(row_ms(4), 400);
        assert_eq!(row_ms(5), 300);
        assert!(row_ms(13) * 12 <= ROWS_MS);
    }
}
