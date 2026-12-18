//! A polite stop of a job. Windows has no signal that asks a program to end: `taskkill /F` and the end of a job end it
//! at once, and a git that is ended at once leaves its `index.lock`, after which nothing can be added, committed or
//! merged in that repository. What programs of the console do listen to is Ctrl+C, so `vecdo-windows stop <pid>` asks
//! the helper that runs a job to send that to every console of its job, and the helper ends the job for sure when it
//! has not ended by itself after `GRACE_MS`.
//!
//! The helper starts its program with a console of its own, without a window, and nothing leaves a job, so a console
//! in the job is shared only with the job. A program in the job can still attach itself to a console of another
//! program, like that of the engine: Ctrl+C is sent only to a console on which every program is of this job.

use std::ffi::OsStr;
use std::io::Write;
use std::mem::{size_of, zeroed};
use std::ptr::{addr_of, null, null_mut};
use std::time::{Duration, Instant};

use windows_sys::Win32::Foundation::{
    CloseHandle, ERROR_ALREADY_EXISTS, FALSE, FILETIME, GetLastError, HANDLE, TRUE, WAIT_OBJECT_0,
};
use windows_sys::Win32::System::Console::{
    AttachConsole, CTRL_BREAK_EVENT, CTRL_C_EVENT, FreeConsole, GenerateConsoleCtrlEvent, GetConsoleProcessList,
    SetConsoleCtrlHandler,
};
use windows_sys::Win32::System::JobObjects::{
    JOBOBJECT_BASIC_ACCOUNTING_INFORMATION, JOBOBJECT_BASIC_PROCESS_ID_LIST, JobObjectBasicAccountingInformation,
    JobObjectBasicProcessIdList, QueryInformationJobObject,
};
use windows_sys::Win32::System::Threading::{
    CreateEventW, EVENT_MODIFY_STATE, GetCurrentProcess, GetCurrentProcessId, GetProcessTimes, INFINITE, OpenEventW,
    OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, SetEvent, Sleep, WaitForMultipleObjects,
};
use windows_sys::core::BOOL;

/// How long a job has to end by itself after it was asked to. The engine waits a moment longer before it ends the
/// helper itself (`JOB_STOP_MS` in windows-helper.ts).
const GRACE_MS: u64 = 2_000;
/// The most programs of a job, and of a console, that are looked at.
const MOST: usize = 4_096;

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
/// it, like every program that was started in a process group of its own, as the engine is by `vecdo`.
pub fn heard_by_programs() {
    // PROBE: what a git does that inherits the ignoring.
    if std::env::var_os("VECDO_STOP_KEEP_IGNORE").is_some() {
        return;
    }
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

/// How many programs of the job run. None when Windows does not say, so that the job is then ended at once.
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

// PROBE: what a stop did, into the file that VECDO_STOP_TRACE names. Goes before this is merged.
fn trace(line: &str) {
    if let Some(file) = std::env::var_os("VECDO_STOP_TRACE") {
        if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(file) {
            let _ = writeln!(file, "{line}");
        }
    }
}

/// Sends Ctrl+C to every console of the job, once each, by attaching this helper to it for a moment.
unsafe fn interrupt(job: HANDLE) {
    unsafe {
        // This helper is on each console while it sends, and must not end by what it sends.
        SetConsoleCtrlHandler(None, TRUE);
        SetConsoleCtrlHandler(Some(stay), TRUE);
        // PROBE: Ctrl+Break instead, and without looking who is on the console.
        let event = if std::env::var_os("VECDO_STOP_EVENT").is_some_and(|kind| kind == "break") {
            CTRL_BREAK_EVENT
        } else {
            CTRL_C_EVENT
        };
        let unchecked = std::env::var_os("VECDO_STOP_UNCHECKED").is_some();
        let me = GetCurrentProcessId();
        let mut told: Vec<u32> = Vec::new();
        let first = members(job);
        trace(&format!("job {first:?}"));
        for pid in first {
            if told.contains(&pid) {
                continue;
            }
            // Never the console that this helper started on, which may be that of the engine.
            FreeConsole();
            if AttachConsole(pid) == FALSE {
                trace(&format!("{pid}: no console, error {}", GetLastError()));
                continue; // it has none, like a program with windows, or has ended
            }
            let Some(there) = on_console() else {
                trace(&format!("{pid}: no list"));
                continue;
            };
            // Asked again, for what has started meanwhile.
            let job_now = members(job);
            let ours = there.iter().all(|other| *other == me || job_now.contains(other));
            if ours || unchecked {
                let sent = GenerateConsoleCtrlEvent(event, 0);
                trace(&format!("{pid}: sent {sent} to {there:?}"));
            } else {
                trace(&format!("{pid}: not ours {there:?} job {job_now:?}"));
            }
            told.extend(there);
        }
        FreeConsole();
    }
}

/// Asks all of the job to end, and waits until it has, at most `GRACE_MS`. The helper then closes the job, which ends
/// for sure what still runs.
pub unsafe fn politely(job: HANDLE) {
    unsafe {
        let asked = Instant::now();
        // On a thread of its own, so that a console that does not answer cannot keep the job from being ended.
        let sent = job as usize;
        std::thread::spawn(move || interrupt(sent as HANDLE));
        while running(job) > 0 && asked.elapsed() < Duration::from_millis(GRACE_MS) {
            Sleep(20);
        }
        trace(&format!("ended after {} ms, running {}", asked.elapsed().as_millis(), running(job)));
    }
}
