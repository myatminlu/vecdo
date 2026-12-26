//! Which programs hold a folder, so that the engine can name them when the folder cannot go: `holders <folder>`. Windows
//! moves or removes no folder while a program works in it, its current folder is in it, or has one of its files open.
//! One line of JSON for each such program: `{"pid":…,"name":"node.exe","path":"C:\\…\\node.exe"}`, `path` when Windows
//! says it. Only reads: it ends nothing. It reads where a program works from the memory of that program only for one of
//! the same user in the same session, which is not protected nor one of the programs of Windows that keep its logins
//! (`Me::checked`), as reading the memory of any program is what tools that steal passwords do, and virus scanners stop
//! a program that does it. The others it names only when the Restart Manager of Windows names them for a file.

use std::collections::BTreeMap;
use std::ffi::{OsString, c_void};
use std::mem::{size_of, zeroed};
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::path::{Path, PathBuf};
use std::ptr::{null, null_mut};

use windows_sys::Wdk::System::Threading::{NtQueryInformationProcess, ProcessBasicInformation, ProcessWow64Information};
use windows_sys::Win32::Foundation::{CloseHandle, ERROR_MORE_DATA, FALSE, HANDLE, INVALID_HANDLE_VALUE};
use windows_sys::Win32::System::Diagnostics::Debug::ReadProcessMemory;
use windows_sys::Win32::Security::{GetLengthSid, GetTokenInformation, IsValidSid, TOKEN_QUERY, TOKEN_USER, TokenUser};
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
};
use windows_sys::Win32::System::RemoteDesktop::ProcessIdToSessionId;
use windows_sys::Win32::System::RestartManager::{
    CCH_RM_SESSION_KEY, RM_PROCESS_INFO, RmEndSession, RmGetList, RmRegisterResources, RmStartSession,
};
use windows_sys::Win32::System::Threading::{
    GetCurrentProcess, GetCurrentProcessId, GetProcessInformation, OpenProcess, OpenProcessToken, PROCESS_NAME_WIN32,
    PROCESS_PROTECTION_LEVEL_INFORMATION, PROCESS_QUERY_INFORMATION, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_VM_READ,
    PROTECTION_LEVEL_NONE, ProcessProtectionLevelInfo, QueryFullProcessImageNameW,
};

/// At most this many files of the folder go to the Restart Manager, which looks at every one: a folder with
/// node_modules has hundreds of thousands. The programs that work in the folder are found without it.
const MOST_FILES: usize = 4000;

/// The programs of Windows whose memory is never read, whoever runs them: those that keep the logins and the sessions,
/// and the virus scanner of Windows. None of them works in a folder of a task.
const NEVER_READ: [&str; 7] =
    ["lsass.exe", "csrss.exe", "smss.exe", "wininit.exe", "winlogon.exe", "services.exe", "msmpeng.exe"];

/// PROCESS_BASIC_INFORMATION, of which only the address of the PEB is read.
#[repr(C)]
pub(crate) struct BasicInformation {
    exit_status: i32,
    pub(crate) peb: usize,
    affinity_mask: usize,
    base_priority: i32,
    unique_process_id: usize,
    inherited_from: usize,
}

struct Holder {
    name: String,
    path: Option<String>,
}

/// Prints the programs that hold `folder`, one line each.
pub fn print(folder: &OsString) -> Result<(), String> {
    let folder = Path::new(folder);
    let inside = Inside::new(folder);
    let own = unsafe { GetCurrentProcessId() };
    // Without knowing who it runs as, it reads the memory of no program.
    let me = Me::now();
    let mut holders: BTreeMap<u32, Holder> = BTreeMap::new();
    for (pid, exe) in processes()? {
        if pid == own || pid == 0 || pid == 4 {
            continue;
        }
        let path = image_of(pid);
        let works = me.as_ref().and_then(|me| current_folder_of(me, pid)).is_some_and(|cwd| inside.has(&cwd));
        let runs = path.as_deref().is_some_and(|image| inside.has(Path::new(image)));
        if works || runs {
            holders.insert(pid, Holder { name: exe, path });
        }
    }
    let mut files = Vec::new();
    collect_files(folder, &mut files);
    for pid in with_open_files(&files) {
        if pid != own && !holders.contains_key(&pid) {
            let path = image_of(pid);
            let name = path.as_deref().map(name_of).unwrap_or_default();
            holders.insert(pid, Holder { name, path });
        }
    }
    for (pid, holder) in holders {
        let line = serde_json::json!({ "pid": pid, "name": holder.name, "path": holder.path });
        println!("{line}");
    }
    Ok(())
}

/// The programs that have one of these files open, each by its name and its id, like `msedge.exe (process 4711)`.
pub fn of_files(files: &[PathBuf]) -> Vec<String> {
    with_open_files(files)
        .into_iter()
        .map(|pid| match image_of(pid) {
            Some(image) => format!("{} (process {pid})", name_of(&image)),
            None => format!("process {pid}"),
        })
        .collect()
}

/// The name of a program by its path, like `msedge.exe`.
fn name_of(image: impl AsRef<Path>) -> String {
    image.as_ref().file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default()
}

/// Whether a path is the folder or in it, the way Windows compares names: without regard to case, and with the long
/// names of both, as a program may have been started in C:\Users\RUNNER~1.
pub(crate) struct Inside {
    folder: String,
}

impl Inside {
    pub(crate) fn new(folder: &Path) -> Self {
        Self { folder: comparable(folder) }
    }

    pub(crate) fn has(&self, path: &Path) -> bool {
        let path = comparable(path);
        path == self.folder || path.starts_with(&format!("{}\\", self.folder))
    }
}

/// The path in one form to compare: its whole long form, in lower case. A path that is not there any more, like the
/// current folder of a program that was removed, takes the long form of the nearest folder above it that is: Windows
/// often names the temp folder with short names, like `C:\Users\RUNNER~1`.
fn comparable(path: &Path) -> String {
    let mut below = Vec::new();
    let mut there = path;
    let whole = loop {
        if let Ok(whole) = std::fs::canonicalize(there) {
            break below.iter().rev().fold(whole, |whole, name| whole.join(name));
        }
        match (there.parent(), there.file_name()) {
            (Some(parent), Some(name)) => {
                below.push(name.to_owned());
                there = parent;
            }
            _ => break path.to_path_buf(),
        }
    };
    let text = whole.to_string_lossy();
    let text = text.strip_prefix(r"\\?\UNC\").map(|rest| format!(r"\\{rest}")).unwrap_or_else(|| {
        text.strip_prefix(r"\\?\").unwrap_or(&text).to_string()
    });
    text.trim_end_matches('\\').to_lowercase()
}

/// The processes of this computer: their ids and the names of their programs.
fn processes() -> Result<Vec<(u32, String)>, String> {
    let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if snapshot == INVALID_HANDLE_VALUE {
        return Err(format!("Could not list the processes: {}", std::io::Error::last_os_error()));
    }
    let mut all = Vec::new();
    let mut entry: PROCESSENTRY32W = unsafe { zeroed() };
    entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;
    let mut more = unsafe { Process32FirstW(snapshot, &mut entry) };
    while more != FALSE {
        let length = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(entry.szExeFile.len());
        all.push((entry.th32ProcessID, String::from_utf16_lossy(&entry.szExeFile[..length])));
        more = unsafe { Process32NextW(snapshot, &mut entry) };
    }
    unsafe { CloseHandle(snapshot) };
    Ok(all)
}

/// A process opened for `access`, closed when dropped.
struct Opened(HANDLE);

impl Opened {
    fn new(pid: u32, access: u32) -> Option<Self> {
        let handle = unsafe { OpenProcess(access, FALSE, pid) };
        (!handle.is_null()).then_some(Self(handle))
    }
}

impl Drop for Opened {
    fn drop(&mut self) {
        unsafe { CloseHandle(self.0) };
    }
}

/// The whole path of the program of a process.
fn image_of(pid: u32) -> Option<String> {
    image_path(&Opened::new(pid, PROCESS_QUERY_LIMITED_INFORMATION)?)
}

fn image_path(process: &Opened) -> Option<String> {
    let mut buffer = vec![0u16; 32768];
    let mut size = buffer.len() as u32;
    let done = unsafe { QueryFullProcessImageNameW(process.0, PROCESS_NAME_WIN32, buffer.as_mut_ptr(), &mut size) };
    (done != FALSE).then(|| String::from_utf16_lossy(&buffer[..size as usize]))
}

/// Who the helper runs as: its session and its user.
struct Me {
    session: u32,
    /// The SID of the user, as its bytes.
    user: Vec<u8>,
}

impl Me {
    fn now() -> Option<Self> {
        let mut session = 0u32;
        if unsafe { ProcessIdToSessionId(GetCurrentProcessId(), &mut session) } == FALSE {
            return None;
        }
        // The handle of GetCurrentProcess stands for this process, and needs no closing.
        Some(Self { session, user: user_of(unsafe { GetCurrentProcess() })? })
    }

    /// A process whose memory may be read: one of the same session and the same user, like the user's own terminal or
    /// server, which is not protected nor one of NEVER_READ. All of it is found out with the least right to a process
    /// that Windows has, as the Task Manager does. The process stays opened with it while its memory is read, so that
    /// its id stays its own meanwhile, and no process of someone else can get it.
    fn checked(&self, pid: u32) -> Option<Opened> {
        if pid == 0 || pid == 4 {
            return None;
        }
        let mut session = 0u32;
        if unsafe { ProcessIdToSessionId(pid, &mut session) } == FALSE || session != self.session {
            return None;
        }
        let process = Opened::new(pid, PROCESS_QUERY_LIMITED_INFORMATION)?;
        let path = image_path(&process)?;
        let name = Path::new(&path).file_name()?.to_string_lossy().into_owned();
        if NEVER_READ.iter().any(|never| name.eq_ignore_ascii_case(never)) || is_protected(&process) {
            return None;
        }
        (user_of(process.0)? == self.user).then_some(process)
    }
}

/// Whether Windows protects a process, like a virus scanner or a part of Windows itself. Also when it does not say.
fn is_protected(process: &Opened) -> bool {
    let mut level: PROCESS_PROTECTION_LEVEL_INFORMATION = unsafe { zeroed() };
    let done = unsafe {
        GetProcessInformation(
            process.0,
            ProcessProtectionLevelInfo,
            &mut level as *mut PROCESS_PROTECTION_LEVEL_INFORMATION as *mut c_void,
            size_of::<PROCESS_PROTECTION_LEVEL_INFORMATION>() as u32,
        )
    };
    done == FALSE || level.ProtectionLevel != PROTECTION_LEVEL_NONE
}

/// The SID of the user that a process runs as, from its token, which only its owner and the administrators may open.
fn user_of(process: HANDLE) -> Option<Vec<u8>> {
    let mut token: HANDLE = null_mut();
    if unsafe { OpenProcessToken(process, TOKEN_QUERY, &mut token) } == FALSE {
        return None;
    }
    let token = Opened(token);
    let mut needed = 0u32;
    unsafe { GetTokenInformation(token.0, TokenUser, null_mut(), 0, &mut needed) };
    if needed == 0 {
        return None;
    }
    // In u64s, for the alignment of TOKEN_USER and its pointer.
    let mut buffer = vec![0u64; (needed as usize).div_ceil(size_of::<u64>())];
    let size = (buffer.len() * size_of::<u64>()) as u32;
    if unsafe { GetTokenInformation(token.0, TokenUser, buffer.as_mut_ptr() as *mut c_void, size, &mut needed) } == FALSE {
        return None;
    }
    let sid = unsafe { (*(buffer.as_ptr() as *const TOKEN_USER)).User.Sid };
    if sid.is_null() || unsafe { IsValidSid(sid) } == FALSE {
        return None;
    }
    let length = unsafe { GetLengthSid(sid) } as usize;
    Some(unsafe { std::slice::from_raw_parts(sid as *const u8, length) }.to_vec())
}

/// The current folder of a process, from its process parameters, as Windows keeps them for it: of a 32-bit program those
/// of its 32-bit half, which is where it changes folders. Only of a process that `Me::checked` allows.
fn current_folder_of(me: &Me, pid: u32) -> Option<PathBuf> {
    let _checked = me.checked(pid)?;
    let process = Opened::new(pid, PROCESS_QUERY_INFORMATION | PROCESS_VM_READ)?;
    let mut peb32: usize = 0;
    let status = unsafe {
        NtQueryInformationProcess(
            process.0,
            ProcessWow64Information,
            &mut peb32 as *mut usize as *mut c_void,
            size_of::<usize>() as u32,
            null_mut(),
        )
    };
    if status >= 0 && peb32 != 0 {
        // PEB32.ProcessParameters at 0x10; RTL_USER_PROCESS_PARAMETERS32.CurrentDirectory.DosPath at 0x24: a length in
        // bytes, and the address of the letters at 0x28.
        let parameters = read::<u32>(&process, peb32 + 0x10)? as usize;
        let length = read::<u16>(&process, parameters + 0x24)? as usize;
        let letters = read::<u32>(&process, parameters + 0x28)? as usize;
        return read_path(&process, letters, length);
    }
    let mut basic: BasicInformation = unsafe { zeroed() };
    let status = unsafe {
        NtQueryInformationProcess(
            process.0,
            ProcessBasicInformation,
            &mut basic as *mut BasicInformation as *mut c_void,
            size_of::<BasicInformation>() as u32,
            null_mut(),
        )
    };
    if status < 0 || basic.peb == 0 {
        return None;
    }
    // PEB.ProcessParameters at 0x20; RTL_USER_PROCESS_PARAMETERS.CurrentDirectory.DosPath at 0x38: a length in bytes,
    // and the address of the letters at 0x40.
    let parameters = read::<u64>(&process, basic.peb + 0x20)? as usize;
    let length = read::<u16>(&process, parameters + 0x38)? as usize;
    let letters = read::<u64>(&process, parameters + 0x40)? as usize;
    read_path(&process, letters, length)
}

fn read<T: Copy>(process: &Opened, address: usize) -> Option<T> {
    let mut value: T = unsafe { zeroed() };
    let mut done = 0usize;
    let ok = unsafe {
        ReadProcessMemory(
            process.0,
            address as *const c_void,
            &mut value as *mut T as *mut c_void,
            size_of::<T>(),
            &mut done,
        )
    };
    (ok != FALSE && done == size_of::<T>()).then_some(value)
}

fn read_path(process: &Opened, address: usize, bytes: usize) -> Option<PathBuf> {
    if address == 0 || bytes == 0 || bytes > 65534 {
        return None;
    }
    let mut letters = vec![0u16; bytes / 2];
    let mut done = 0usize;
    let ok = unsafe {
        ReadProcessMemory(process.0, address as *const c_void, letters.as_mut_ptr() as *mut c_void, bytes, &mut done)
    };
    (ok != FALSE && done == bytes).then(|| PathBuf::from(OsString::from_wide(&letters)))
}

/// The processes that have one of the files open, as the Restart Manager finds them.
fn with_open_files(files: &[PathBuf]) -> Vec<u32> {
    if files.is_empty() {
        return Vec::new();
    }
    let names: Vec<Vec<u16>> =
        files.iter().map(|file| file.as_os_str().encode_wide().chain(std::iter::once(0)).collect()).collect();
    let pointers: Vec<*const u16> = names.iter().map(|name| name.as_ptr()).collect();
    let mut session = 0u32;
    let mut key = [0u16; CCH_RM_SESSION_KEY as usize + 1];
    if unsafe { RmStartSession(&mut session, 0, key.as_mut_ptr()) } != 0 {
        return Vec::new();
    }
    let mut found = Vec::new();
    let registered =
        unsafe { RmRegisterResources(session, pointers.len() as u32, pointers.as_ptr(), 0, null(), 0, null()) };
    if registered == 0 {
        let mut needed = 0u32;
        let mut count = 0u32;
        let mut reasons = 0u32;
        let mut result = unsafe { RmGetList(session, &mut needed, &mut count, null_mut(), &mut reasons) };
        if result == ERROR_MORE_DATA {
            let mut infos: Vec<RM_PROCESS_INFO> = (0..needed).map(|_| unsafe { zeroed() }).collect();
            count = needed;
            result = unsafe { RmGetList(session, &mut needed, &mut count, infos.as_mut_ptr(), &mut reasons) };
            if result == 0 {
                found.extend(infos.iter().take(count as usize).map(|info| info.Process.dwProcessId));
            }
        }
    }
    unsafe { RmEndSession(session) };
    found
}

/// The files in a folder and its folders, without following links, until there are MOST_FILES.
fn collect_files(folder: &Path, files: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(folder) else { return };
    for entry in entries.flatten() {
        if files.len() >= MOST_FILES {
            return;
        }
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_dir() {
            collect_files(&entry.path(), files);
        } else if kind.is_file() {
            files.push(entry.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::{Command, Stdio};

    /// Starts ping of `system_folder` (System32, or SysWOW64 for the 32-bit one) in a folder in the temp folder, and
    /// asserts that the folder holds it, and that another does not.
    fn works_in(system_folder: &str) {
        let system = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
        let ping = Path::new(&system).join(system_folder).join("PING.EXE");
        if !ping.exists() {
            return; // a Windows without 32-bit programs
        }
        let folder = std::env::temp_dir().join(format!("vecdo-holders-{system_folder}-{}", std::process::id()));
        let inner = folder.join("inner");
        std::fs::create_dir_all(&inner).unwrap();
        let mut program = Command::new(&ping)
            .args(["-n", "30", "127.0.0.1"])
            .current_dir(&inner)
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        std::thread::sleep(std::time::Duration::from_millis(500));
        let me = Me::now().expect("who the test runs as");
        let cwd = current_folder_of(&me, program.id());
        // Compared while the folder is there, as Vecdo does.
        let inside = Inside::new(&folder);
        let elsewhere = Inside::new(&std::env::temp_dir().join("vecdo-holders-elsewhere"));
        let held = cwd.as_ref().map(|cwd| (inside.has(cwd), elsewhere.has(cwd)));
        let _ = program.kill();
        let _ = program.wait();
        let _ = std::fs::remove_dir_all(&folder);
        let cwd = cwd.expect("the current folder of the program");
        let (held_here, held_elsewhere) = held.unwrap();
        assert!(held_here, "{} is not in {}", cwd.display(), folder.display());
        assert!(!held_elsewhere);
    }

    fn system_program(name: &str) -> PathBuf {
        let system = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
        Path::new(&system).join("System32").join(name)
    }

    /// The session and the user of each process by its id, as tasklist tells them, which reads the memory of no process:
    /// another way to know them than `Me::checked`.
    fn listed() -> BTreeMap<u32, (u32, String)> {
        let output = Command::new(system_program("tasklist.exe")).args(["/V", "/FO", "CSV", "/NH"]).output().unwrap();
        // "Image Name","PID","Session Name","Session#","Mem Usage","Status","User Name","CPU Time","Window Title"
        String::from_utf8_lossy(&output.stdout)
            .lines()
            .filter_map(|line| {
                let fields: Vec<&str> = line.trim().trim_matches('"').split("\",\"").collect();
                let pid = fields.get(1)?.parse().ok()?;
                Some((pid, (fields.get(3)?.parse().ok()?, fields.get(6)?.to_lowercase())))
            })
            .collect()
    }

    #[test]
    fn only_programs_of_the_same_user_in_the_same_session_are_read() {
        let me = Me::now().expect("who the test runs as");
        let all = processes().unwrap();
        let read: Vec<(u32, String)> = all.iter().filter(|(pid, _)| me.checked(*pid).is_some()).cloned().collect();
        // The test itself is one that may be read.
        assert!(read.iter().any(|(pid, _)| *pid == std::process::id()), "{read:?}");
        // Those of Windows that keep its logins are always there, and never read.
        for never in ["lsass.exe", "services.exe", "wininit.exe", "smss.exe", "csrss.exe"] {
            assert!(all.iter().any(|(_, exe)| exe.eq_ignore_ascii_case(never)), "{never} is not there");
        }
        let never: Vec<_> =
            read.iter().filter(|(_, exe)| NEVER_READ.iter().any(|name| exe.eq_ignore_ascii_case(name))).collect();
        assert!(never.is_empty(), "{never:?}");
        // Each one that is read runs in the session of the test and as its user, as tasklist says too.
        let output = Command::new(system_program("whoami.exe")).output().unwrap();
        let user = String::from_utf8_lossy(&output.stdout).trim().to_lowercase();
        let listed = listed();
        let others = listed.values().filter(|(session, them)| *session != me.session || *them != user).count();
        println!("{} of {} processes are read; {others} of another user or session are there", read.len(), all.len());
        for (pid, exe) in &read {
            // One that ended meanwhile tasklist does not know.
            let Some((session, them)) = listed.get(pid) else { continue };
            assert_eq!(*session, me.session, "{exe} ({pid}) runs in another session");
            assert_eq!(*them, user, "{exe} ({pid}) runs as another user");
        }
    }

    #[test]
    fn a_path_that_is_gone_is_compared_by_the_folder_above_it_that_is_there() {
        // The temp folder as Windows names it, often with short names, and a folder in it that is not there.
        let folder = std::env::temp_dir().join(format!("vecdo-holders-gone-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let inside = Inside::new(&folder);
        let gone = folder.join("gone").join("deeper");
        let held = inside.has(&gone);
        let next_to_it = inside.has(&std::env::temp_dir().join(format!("vecdo-holders-gone-{}-2", std::process::id())));
        let _ = std::fs::remove_dir_all(&folder);
        assert!(held, "{} is not in {}", gone.display(), folder.display());
        assert!(!next_to_it);
    }

    #[test]
    fn a_program_that_works_in_a_folder_holds_it_and_one_elsewhere_does_not() {
        works_in("System32");
    }

    #[test]
    fn a_32_bit_program_that_works_in_a_folder_holds_it_too() {
        works_in("SysWOW64");
    }

    #[test]
    fn a_name_that_only_begins_like_the_folder_is_not_in_it() {
        let inside = Inside { folder: r"c:\data\workspaces\shop\copy".into() };
        assert!(inside.has(Path::new(r"C:\Data\Workspaces\Shop\Copy\src")));
        assert!(inside.has(Path::new(r"c:\data\workspaces\shop\copy\")));
        assert!(!inside.has(Path::new(r"c:\data\workspaces\shop\copy-2")));
    }

    #[test]
    fn a_program_that_keeps_a_file_of_the_folder_open_holds_it() {
        let folder = std::env::temp_dir().join(format!("vecdo-holders-open-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let system = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
        let cmd = Path::new(&system).join("System32").join("cmd.exe");
        // cmd.exe keeps held.txt open while ping writes into it, and works in the folder of the test, not in this one.
        let mut program = Command::new(&cmd)
            .args(["/d", "/c", "ping -n 30 127.0.0.1 > held.txt"])
            .current_dir(&folder)
            .spawn()
            .unwrap();
        std::thread::sleep(std::time::Duration::from_millis(1000));
        let mut files = Vec::new();
        collect_files(&folder, &mut files);
        let found = with_open_files(&files);
        let _ = Command::new(Path::new(&system).join("System32").join("taskkill.exe"))
            .args(["/PID", &program.id().to_string(), "/T", "/F"])
            .output();
        let _ = program.wait();
        let _ = std::fs::remove_dir_all(&folder);
        assert!(found.contains(&program.id()), "{found:?}");
    }
}
