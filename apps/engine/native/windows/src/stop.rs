//! A polite stop of a job. Windows has no signal that asks a program to end: `taskkill /F` and the end of a job end it
//! at once, and a git that is ended at once leaves its `index.lock`, after which nothing can be added, committed or
//! merged in that repository. What programs of the console do listen to is Ctrl+C, so `vecdo-windows stop <pid>` asks
//! the helper that runs a job to send that to every console of its job, and the helper ends the job for sure when it
//! has not ended by itself after `GRACE_MS`. Tried on Windows 11 (#241): Git for Windows takes its lock away on Ctrl+C,
//! also in the data guard, and leaves it when it is ended at once.
//!
//! Ctrl+C ends a program, not the script that started it, and a stop must never make a script skip a step and go on.
//! So two things are done before Ctrl+C is sent. The job starts no new program from then on. And the shells that go on
//! are ended at once, as every program was before, because what a shell does itself needs no new program, like `del`,
//! `rd` and `move` of `cmd.exe` or writing a file (all tried, #241):
//! - `cmd.exe` asks "Terminate batch job (Y/N)?", gets no answer and goes on with the next line. What it started hears
//!   Ctrl+C.
//! - The shells of Git for Windows, MSYS2 and Cygwin do not hear Ctrl+C without a terminal, and start a program of
//!   Windows so that it does not hear it either. So everything under such a shell is ended with it: a git that a
//!   script of `sh` runs still leaves its lock, as before.
//! - PowerShell ends its whole line, and stays.
//!
//! Another program that runs a script and goes on after Ctrl+C still can, with what it does itself, until the job is
//! ended.
//!
//! The helper starts its program with a console of its own, without a window, and nothing leaves a job, so a console
//! in the job is shared only with the job. A program in the job can still attach itself to a console of another
//! program, like that of the engine: Ctrl+C is sent only to a console on which every program is of this job.

use std::collections::HashMap;
use std::ffi::OsStr;
use std::mem::{size_of, zeroed};
use std::ptr::{addr_of, null, null_mut};
use std::time::{Duration, Instant};

use windows_sys::Win32::Foundation::{
    CloseHandle, ERROR_ALREADY_EXISTS, FALSE, FILETIME, GetLastError, HANDLE, INVALID_HANDLE_VALUE, TRUE,
    WAIT_OBJECT_0,
};
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
};
use windows_sys::Win32::System::Console::{
    AttachConsole, CTRL_BREAK_EVENT, CTRL_C_EVENT, FreeConsole, GenerateConsoleCtrlEvent, GetConsoleProcessList,
    SetConsoleCtrlHandler,
};
use windows_sys::Win32::System::JobObjects::{
    IsProcessInJob, JOB_OBJECT_LIMIT_ACTIVE_PROCESS, JOBOBJECT_BASIC_ACCOUNTING_INFORMATION,
    JOBOBJECT_BASIC_PROCESS_ID_LIST, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectBasicAccountingInformation,
    JobObjectBasicProcessIdList, JobObjectExtendedLimitInformation, QueryInformationJobObject,
    SetInformationJobObject,
};
use windows_sys::Win32::System::Threading::{
    CreateEventW, EVENT_MODIFY_STATE, GetCurrentProcess, GetCurrentProcessId, GetProcessTimes, INFINITE, OpenEventW,
    OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE,
    QueryFullProcessImageNameW, SetEvent, Sleep, TerminateProcess, WaitForMultipleObjects,
};
use windows_sys::core::BOOL;

/// How long a job has to end by itself after it was asked to. The engine waits a moment longer before it ends the
/// helper itself (`JOB_STOP_MS` in windows-helper.ts).
const GRACE_MS: u64 = 2_000;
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
    Other,
}

/// What a program is, by the whole path of its file, whatever its folder and its capitals.
fn kind_of(path: &str) -> Kind {
    match path.rsplit(['\\', '/']).next().unwrap_or(path).to_lowercase().as_str() {
        "cmd.exe" => Kind::Cmd,
        "sh.exe" | "bash.exe" | "dash.exe" | "zsh.exe" => Kind::DeafShell,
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

/// The numbers of the programs of a job that are ended at once when it is asked to stop: `cmd.exe` itself, and a deaf
/// shell with all that it started, and that started. A program counts as started by another only when that one is of
/// the job and older, because Windows gives the number of a program that has ended to a new one.
fn ended_at_once(programs: &[Program]) -> Vec<u32> {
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
    programs
        .iter()
        .filter(|program| program.kind == Kind::Cmd || under_a_deaf_shell(program))
        .map(|program| program.pid)
        .collect()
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

/// How many programs of the job run, 0 when Windows does not say, so that the job is then ended at once.
unsafe fn running(job: HANDLE) -> u32 {
    unsafe {
        let mut facts: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = zeroed();
        let size = size_of::<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION>() as u32;
        let class = JobObjectBasicAccountingInformation;
        let told = QueryInformationJobObject(job, class, &mut facts as *mut _ as *mut _, size, null_mut());
        if told == FALSE { 0 } else { facts.ActiveProcesses }
    }
}

/// The numbers of the programs in the job.
unsafe fn members(job: HANDLE) -> Vec<u32> {
    unsafe {
        // Two counts, then the numbers. When there are more than fit, Windows gives those that do.
        let mut space = vec![0u64; MOST + 1];
        let list = space.as_mut_ptr() as *mut JOBOBJECT_BASIC_PROCESS_ID_LIST;
        let size = (space.len() * size_of::<u64>()) as u32;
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

/// Ends the shells of the job at once, and what does not hear Ctrl+C under them (`ended_at_once`), so that no script
/// goes on when its program has ended by Ctrl+C. Only a program that is in the job now: Windows may have given the
/// number of one that has ended to another.
unsafe fn end_shells(job: HANDLE) {
    unsafe {
        let parents = parents();
        let mut open: Vec<(Program, HANDLE)> = Vec::new();
        for pid in members(job) {
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE, FALSE, pid);
            if process.is_null() {
                continue;
            }
            let mut path = vec![0u16; 32_768];
            let mut length = path.len() as u32;
            let mut ours: BOOL = FALSE;
            let named = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, path.as_mut_ptr(), &mut length);
            let in_job = IsProcessInJob(process, job, &mut ours) != FALSE && ours != FALSE;
            match (named != FALSE && in_job, started(process)) {
                (true, Some(started)) => {
                    let kind = kind_of(&String::from_utf16_lossy(&path[..length as usize]));
                    let parent = parents.get(&pid).copied().unwrap_or(0);
                    open.push((Program { pid, parent, started, kind }, process));
                }
                _ => {
                    CloseHandle(process);
                }
            }
        }
        let programs: Vec<Program> = open.iter().map(|(program, _)| *program).collect();
        let doomed = ended_at_once(&programs);
        for (program, process) in open {
            if doomed.contains(&program.pid) {
                TerminateProcess(process, 1);
            }
            CloseHandle(process);
        }
    }
}

/// Sends Ctrl+C to every console of the job, once each, by attaching this helper to it for a moment.
unsafe fn interrupt(job: HANDLE) {
    unsafe {
        let me = GetCurrentProcessId();
        let mut told: Vec<u32> = Vec::new();
        for pid in members(job) {
            if told.contains(&pid) {
                continue;
            }
            // Never the console that this helper started on, which may be that of the engine.
            FreeConsole();
            if AttachConsole(pid) == FALSE {
                continue; // it has none, like a program with windows, or has ended
            }
            // This helper is on the console while it sends, and must not end by what it sends.
            SetConsoleCtrlHandler(None, TRUE);
            let Some(there) = on_console() else { continue };
            // A console that was asked already, on which this program was not seen then, like one that had just
            // started: a second Ctrl+C would end a git while it takes its lock away.
            let asked = there.iter().any(|other| *other != me && told.contains(other));
            // Asked again, for what has started meanwhile.
            let ours = members(job);
            if !asked && there.iter().all(|other| *other == me || ours.contains(other)) {
                GenerateConsoleCtrlEvent(CTRL_C_EVENT, 0);
            }
            told.extend(there);
        }
        FreeConsole();
    }
}

/// Asks all of the job to end, and waits until it has, at most `GRACE_MS`. The helper then closes the job, which ends
/// for sure what still runs, like a program that does not listen.
pub unsafe fn politely(job: HANDLE) {
    unsafe {
        let asked = Instant::now();
        no_new_programs(job);
        end_shells(job);
        // On a thread of its own, so that a console that does not answer cannot keep the job from being ended.
        let sent = job as usize;
        std::thread::spawn(move || interrupt(sent as HANDLE));
        while running(job) > 0 && asked.elapsed() < Duration::from_millis(GRACE_MS) {
            Sleep(20);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_shell_is_known_by_the_name_of_its_program() {
        assert_eq!(kind_of("C:\\Windows\\System32\\cmd.exe"), Kind::Cmd);
        assert_eq!(kind_of("C:\\WINDOWS\\system32\\CMD.EXE"), Kind::Cmd);
        assert_eq!(kind_of("C:\\Program Files\\Git\\usr\\bin\\sh.exe"), Kind::DeafShell);
        assert_eq!(kind_of("C:/Program Files/Git/bin/bash.exe"), Kind::DeafShell);
        assert_eq!(kind_of("C:\\Program Files\\Git\\mingw64\\bin\\git.exe"), Kind::Other);
        assert_eq!(kind_of("C:\\Program Files\\PowerShell\\7\\pwsh.exe"), Kind::Other);
        assert_eq!(kind_of("C:\\tools\\notcmd.exe"), Kind::Other);
        assert_eq!(kind_of("C:\\tools\\cmd.exe.bak"), Kind::Other);
    }

    fn program(pid: u32, parent: u32, started: u64, kind: Kind) -> Program {
        Program { pid, parent, started, kind }
    }

    #[test]
    fn cmd_is_ended_alone_and_what_it_started_is_asked() {
        // cmd.exe runs a batch file with a git in it.
        let job = [program(10, 1, 100, Kind::Cmd), program(11, 10, 101, Kind::Other)];
        assert_eq!(ended_at_once(&job), vec![10]);
    }

    #[test]
    fn a_deaf_shell_is_ended_with_all_under_it_and_what_started_it_is_asked() {
        // PowerShell runs a git, whose filter runs in sh, which runs sleep and a git of its own.
        let job = [
            program(20, 1, 100, Kind::Other),
            program(21, 20, 101, Kind::Other),
            program(22, 21, 102, Kind::DeafShell),
            program(23, 22, 103, Kind::Other),
            program(24, 23, 104, Kind::Other),
        ];
        assert_eq!(ended_at_once(&job), vec![22, 23, 24]);
    }

    #[test]
    fn a_number_that_an_older_shell_had_makes_nothing_its_child() {
        // The program 31 says that 30 started it, but this 30 is younger: Windows gave the number to a new shell.
        let job = [program(30, 1, 200, Kind::DeafShell), program(31, 30, 100, Kind::Other)];
        assert_eq!(ended_at_once(&job), vec![30]);
        // And numbers that go in a circle end the search.
        let circle = [program(40, 41, 100, Kind::Other), program(41, 40, 100, Kind::Other)];
        assert_eq!(ended_at_once(&circle), Vec::<u32>::new());
    }
}
