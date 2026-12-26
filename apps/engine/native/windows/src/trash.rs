//! The Recycle Bin of Windows, for what an agent asks to move to the Trash and the user allowed (trash.ts).
//!
//! `vecdo-windows trash <path>` moves one file or folder there, and never deletes anything for good: Windows itself does
//! that without a word with what the Recycle Bin does not take, like something that is larger than it, on a drive without
//! one, or where the user turned it off. So it is asked before each item whether it goes to the Recycle Bin
//! (`PreDeleteItem`, in the same way as Chromium), and else nothing happens and the user hears why. Of a file that is
//! larger than the Recycle Bin the answer to that is wrong, so its size is compared first (`largest_in_the_bin`).
//!
//! `vecdo-windows size <path>` says how many bytes a file or a folder has, without following a link out of it.

use std::cell::Cell;
use std::ffi::{OsStr, OsString, c_void};
use std::fs;
use std::mem::{size_of, zeroed};
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::os::windows::fs::MetadataExt;
use std::path::Path;
use std::ptr::{null, null_mut};
use std::rc::Rc;

use windows::Win32::Foundation::{E_ABORT, E_ACCESSDENIED};
use windows::Win32::System::Com::{
    CLSCTX_ALL, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoCreateInstance, CoInitializeEx, CoTaskMemFree,
};
use windows::Win32::UI::Shell::{
    COPYENGINE_E_ACCESS_DENIED_DEST, COPYENGINE_E_ACCESS_DENIED_SRC, COPYENGINE_E_RECYCLE_BIN_NOT_FOUND,
    COPYENGINE_E_RECYCLE_FORCE_NUKE, COPYENGINE_E_RECYCLE_PATH_TOO_LONG, COPYENGINE_E_RECYCLE_SIZE_TOO_BIG,
    COPYENGINE_E_RECYCLE_UNKNOWN_ERROR, COPYENGINE_E_SHARING_VIOLATION_DEST, COPYENGINE_E_SHARING_VIOLATION_SRC,
    FOF_NO_UI, FOFX_ADDUNDORECORD, FOFX_RECYCLEONDELETE, FileOperation, IFileOperation, IFileOperationProgressSink,
    IFileOperationProgressSink_Impl, IShellItem, SHCreateItemFromParsingName, SIGDN_FILESYSPATH,
    TSF_DELETE_RECYCLE_IF_POSSIBLE,
};
use windows::core::{Error, HRESULT, PCWSTR, Ref, Result as Outcome, implement};
use windows_sys::Win32::Foundation::{CloseHandle, ERROR_SUCCESS, FALSE, HANDLE, INVALID_HANDLE_VALUE};
use windows_sys::Win32::Storage::FileSystem::{
    CreateFileW, FILE_ATTRIBUTE_OFFLINE, FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS, FILE_FLAG_BACKUP_SEMANTICS,
    FILE_FLAG_OPEN_REPARSE_POINT, FILE_ID_INFO, FILE_READ_ATTRIBUTES, FILE_SHARE_DELETE, FILE_SHARE_READ,
    FILE_SHARE_WRITE, FileIdInfo, GetDiskFreeSpaceExW, GetFileInformationByHandleEx, GetFinalPathNameByHandleW,
    OPEN_EXISTING, VOLUME_NAME_GUID,
};
use windows_sys::Win32::System::Registry::{
    HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_DWORD, RegGetValueW,
};

const NOT_TAKEN: &str = "the Recycle Bin does not take it: it is too big for it, its drive has none, or it is turned off. Windows would delete it for good, so it stays where it is";
/// Where the settings of the Recycle Bin are, those of the user and those of a rule of the computer.
const SETTINGS: &str = r"Software\Microsoft\Windows\CurrentVersion";
/// ERROR_SHARING_VIOLATION as an HRESULT.
const SHARING_VIOLATION: HRESULT = HRESULT(0x8007_0020_u32 as i32);

/// What Windows said of the item while it moved it.
#[derive(Default)]
struct Seen {
    not_taken: Cell<bool>,
    in_the_bin: Cell<bool>,
    failed: Cell<HRESULT>,
}

#[implement(IFileOperationProgressSink)]
struct Watch {
    seen: Rc<Seen>,
}

#[allow(non_snake_case)]
impl IFileOperationProgressSink_Impl for Watch_Impl {
    fn PreDeleteItem(&self, flags: u32, _item: Ref<IShellItem>) -> Outcome<()> {
        // Without this flag the item would be deleted for good. An error here ends the whole move before it.
        if flags & TSF_DELETE_RECYCLE_IF_POSSIBLE.0 as u32 == 0 {
            self.seen.not_taken.set(true);
            return Err(E_ABORT.into());
        }
        Ok(())
    }

    fn PostDeleteItem(&self, _flags: u32, _item: Ref<IShellItem>, done: HRESULT, there: Ref<IShellItem>) -> Outcome<()> {
        if done.is_err() {
            self.seen.failed.set(done);
        } else if there.is_some() {
            // The item as it is in the Recycle Bin now: nothing for one that was deleted for good.
            self.seen.in_the_bin.set(true);
        }
        Ok(())
    }

    fn StartOperations(&self) -> Outcome<()> {
        Ok(())
    }
    fn FinishOperations(&self, _done: HRESULT) -> Outcome<()> {
        Ok(())
    }
    fn PreRenameItem(&self, _flags: u32, _item: Ref<IShellItem>, _name: &PCWSTR) -> Outcome<()> {
        Ok(())
    }
    fn PostRenameItem(&self, _flags: u32, _item: Ref<IShellItem>, _name: &PCWSTR, _done: HRESULT, _new: Ref<IShellItem>) -> Outcome<()> {
        Ok(())
    }
    fn PreMoveItem(&self, _flags: u32, _item: Ref<IShellItem>, _to: Ref<IShellItem>, _name: &PCWSTR) -> Outcome<()> {
        Ok(())
    }
    fn PostMoveItem(&self, _flags: u32, _item: Ref<IShellItem>, _to: Ref<IShellItem>, _name: &PCWSTR, _done: HRESULT, _new: Ref<IShellItem>) -> Outcome<()> {
        Ok(())
    }
    fn PreCopyItem(&self, _flags: u32, _item: Ref<IShellItem>, _to: Ref<IShellItem>, _name: &PCWSTR) -> Outcome<()> {
        Ok(())
    }
    fn PostCopyItem(&self, _flags: u32, _item: Ref<IShellItem>, _to: Ref<IShellItem>, _name: &PCWSTR, _done: HRESULT, _new: Ref<IShellItem>) -> Outcome<()> {
        Ok(())
    }
    fn PreNewItem(&self, _flags: u32, _to: Ref<IShellItem>, _name: &PCWSTR) -> Outcome<()> {
        Ok(())
    }
    fn PostNewItem(&self, _flags: u32, _to: Ref<IShellItem>, _name: &PCWSTR, _template: &PCWSTR, _attributes: u32, _done: HRESULT, _new: Ref<IShellItem>) -> Outcome<()> {
        Ok(())
    }
    fn UpdateProgress(&self, _total: u32, _so_far: u32) -> Outcome<()> {
        Ok(())
    }
    fn ResetTimer(&self) -> Outcome<()> {
        Ok(())
    }
    fn PauseTimer(&self) -> Outcome<()> {
        Ok(())
    }
    fn ResumeTimer(&self) -> Outcome<()> {
        Ok(())
    }
}

/// Moves the file, the folder or the link at `path` to the Recycle Bin, or says why it is where it was.
pub fn recycle(path: &OsStr) -> Result<(), String> {
    if !is_whole(path) {
        return Err("it is no whole path on a drive of this computer".into());
    }
    recycle_below(path, largest_in_the_bin(path))
}

/// The same for a whole path, with the bytes from which on the Recycle Bin does not take a file.
fn recycle_below(path: &OsStr, limit: u64) -> Result<(), String> {
    let asked = identity(path).ok_or("it is not there, or Windows does not let this user look at it")?;
    // Windows says itself that a folder is too large, and the size of one is not told here.
    if fs::symlink_metadata(path).map_err(|error| error.to_string())?.len() >= limit {
        return Err(NOT_TAKEN.into());
    }
    let seen = Rc::new(Seen::default());
    let done = perform(path, &asked, &seen);
    if seen.in_the_bin.get() {
        return Ok(());
    }
    if seen.not_taken.get() {
        return Err(NOT_TAKEN.into());
    }
    let failed = seen.failed.get();
    let why = match done {
        Err(why) => why,
        Ok(()) if failed.is_err() => in_words(&Error::from(failed)),
        Ok(()) => "Windows did not say why".into(),
    };
    match identity(path) {
        Some(_) => Err(why),
        // Never seen, and never kept quiet if it is.
        None => Err(format!("it is gone, but Windows did not say that it is in the Recycle Bin: {why}")),
    }
}

fn perform(path: &OsStr, asked: &Identity, seen: &Rc<Seen>) -> Result<(), String> {
    let name = with_zero(path);
    // The helper ends right after this, and Windows then takes back what it gave to it.
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE).ok().map_err(|error| in_words(&error))?;
        let item: IShellItem =
            SHCreateItemFromParsingName(PCWSTR(name.as_ptr()), None).map_err(|error| in_words(&error))?;
        // The shell reads some names in another way than the disk, like "notes." as "notes", which is another file.
        let found = item.GetDisplayName(SIGDN_FILESYSPATH).map_err(|error| in_words(&error))?;
        let shell = OsString::from_wide(found.as_wide());
        CoTaskMemFree(Some(found.0 as *const c_void));
        if identity(&shell).as_ref() != Some(asked) {
            return Err("the Recycle Bin cannot take a file or a folder with this name".into());
        }
        let operation: IFileOperation =
            CoCreateInstance(&FileOperation, None, CLSCTX_ALL).map_err(|error| in_words(&error))?;
        let sink: IFileOperationProgressSink = Watch { seen: seen.clone() }.into();
        operation
            .SetOperationFlags(FOF_NO_UI | FOFX_RECYCLEONDELETE | FOFX_ADDUNDORECORD)
            .and_then(|()| operation.DeleteItem(&item, &sink))
            .and_then(|()| operation.PerformOperations())
            .map_err(|error| in_words(&error))
    }
}

fn in_words(error: &Error) -> String {
    match error.code() {
        // Of a folder with an open file in it, Windows says that the other end of the move is in use.
        COPYENGINE_E_SHARING_VIOLATION_SRC | COPYENGINE_E_SHARING_VIOLATION_DEST | SHARING_VIOLATION => {
            "a program still uses it, or something in it".into()
        }
        COPYENGINE_E_ACCESS_DENIED_SRC | COPYENGINE_E_ACCESS_DENIED_DEST | E_ACCESSDENIED => {
            "Windows does not let this user move it".into()
        }
        COPYENGINE_E_RECYCLE_BIN_NOT_FOUND
        | COPYENGINE_E_RECYCLE_FORCE_NUKE
        | COPYENGINE_E_RECYCLE_PATH_TOO_LONG
        | COPYENGINE_E_RECYCLE_SIZE_TOO_BIG
        | COPYENGINE_E_RECYCLE_UNKNOWN_ERROR => NOT_TAKEN.into(),
        code => format!("Windows error 0x{:08X} {}", code.0 as u32, error.message().trim()).trim().into(),
    }
}

/// `C:\` and a name, without a `/` or the `:` of a stream: what the shell and the disk both read as this one path.
fn is_whole(path: &OsStr) -> bool {
    let units: Vec<u16> = path.encode_wide().collect();
    let is = |index: usize, wanted: u8| units.get(index) == Some(&u16::from(wanted));
    units.len() > 3
        && units[0] < 128
        && (units[0] as u8).is_ascii_alphabetic()
        && is(1, b':')
        && is(2, b'\\')
        && !units[2..].iter().any(|unit| [0, u16::from(b':'), u16::from(b'/')].contains(unit))
}

/// Which file it is, whatever its name: the volume and the number of the file there.
#[derive(PartialEq, Debug)]
struct Identity(u64, [u8; 16]);

/// Of the link itself, not of what it points to. `None` when nothing is there.
fn identity(path: &OsStr) -> Option<Identity> {
    with_handle(path, |handle| {
        let mut info: FILE_ID_INFO = unsafe { zeroed() };
        let read = unsafe {
            GetFileInformationByHandleEx(
                handle,
                FileIdInfo,
                &mut info as *mut FILE_ID_INFO as *mut c_void,
                size_of::<FILE_ID_INFO>() as u32,
            )
        };
        (read != FALSE).then_some(Identity(info.VolumeSerialNumber, info.FileId.Identifier))
    })
}

/// How large the Recycle Bin of the drive of `path` is, in bytes: as the user or a rule of the computer set it, and
/// where nothing says so, a twentieth of the drive, which is less than Windows takes by itself. Windows deletes a file
/// that is larger for good, although it says before that it goes there, as a Windows 11 of GitHub did on 2026-12-27. 0
/// where no drive is known, which has none.
fn largest_in_the_bin(path: &OsStr) -> u64 {
    let Some(volume) = with_handle(path, volume_of) else { return 0 };
    let mut all = 0;
    let read = unsafe { GetDiskFreeSpaceExW(with_zero(volume.as_ref()).as_ptr(), null_mut(), &mut all, null_mut()) };
    if read == FALSE {
        return 0;
    }
    let id = volume.trim_start_matches(r"\\?\Volume").trim_end_matches('\\');
    let set = number_in(HKEY_CURRENT_USER, &format!(r"{SETTINGS}\Explorer\BitBucket\Volume\{id}"), "MaxCapacity");
    let mut largest = set.map_or(all / 20, |megabytes| u64::from(megabytes) * 1024 * 1024);
    for root in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
        if let Some(percent) = number_in(root, &format!(r"{SETTINGS}\Policies\Explorer"), "RecycleBinSize") {
            largest = largest.min(all / 100 * u64::from(percent.min(100)));
        }
    }
    largest
}

/// The drive that a file is on, by the name that Windows gave it: `\\?\Volume{…}\`.
fn volume_of(handle: HANDLE) -> Option<String> {
    let mut name = vec![0u16; 32 * 1024];
    let length = unsafe { GetFinalPathNameByHandleW(handle, name.as_mut_ptr(), name.len() as u32, VOLUME_NAME_GUID) };
    let name = String::from_utf16_lossy(name.get(..length as usize)?);
    let end = name.starts_with(r"\\?\Volume{").then(|| name.find('}'))??;
    Some(format!(r"{}\", &name[..=end]))
}

fn number_in(root: HKEY, key: &str, value: &str) -> Option<u32> {
    let (key, value) = (with_zero(key.as_ref()), with_zero(value.as_ref()));
    let (mut number, mut length) = (0u32, size_of::<u32>() as u32);
    let read = unsafe {
        RegGetValueW(
            root,
            key.as_ptr(),
            value.as_ptr(),
            RRF_RT_REG_DWORD,
            null_mut(),
            &mut number as *mut u32 as *mut c_void,
            &mut length,
        )
    };
    (read == ERROR_SUCCESS).then_some(number)
}

/// What `look` finds of the file, the folder or the link itself at `path`. `None` when nothing is there.
fn with_handle<T>(path: &OsStr, look: impl FnOnce(HANDLE) -> Option<T>) -> Option<T> {
    let mut whole = OsString::from(r"\\?\");
    whole.push(path);
    let name = with_zero(&whole);
    let handle = unsafe {
        CreateFileW(
            name.as_ptr(),
            FILE_READ_ATTRIBUTES,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            null(),
            OPEN_EXISTING,
            FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS,
            null_mut(),
        )
    };
    if handle == INVALID_HANDLE_VALUE {
        return None;
    }
    let found = look(handle);
    unsafe { CloseHandle(handle) };
    found
}

fn with_zero(text: &OsStr) -> Vec<u16> {
    text.encode_wide().chain(std::iter::once(0)).collect()
}

/// The bytes of a file, or of all that is in a folder, as far as it can be read. A link counts by itself, and what only
/// the cloud has, like a file of OneDrive that was not opened here yet, takes no room on this computer.
pub fn size(path: &Path) -> Result<u64, String> {
    let found = fs::symlink_metadata(path).map_err(|error| error.to_string())?;
    if !found.is_dir() {
        return Ok(on_disk(&found));
    }
    let mut total = 0;
    let mut folders = vec![path.to_path_buf()];
    while let Some(folder) = folders.pop() {
        let Ok(entries) = fs::read_dir(&folder) else { continue };
        for entry in entries.flatten() {
            let Ok(about) = entry.metadata() else { continue };
            // Not a junction or a link to a folder: these are links here, never folders.
            if about.is_dir() {
                folders.push(entry.path());
            } else {
                total += on_disk(&about);
            }
        }
    }
    Ok(total)
}

fn on_disk(about: &fs::Metadata) -> u64 {
    let elsewhere = FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS | FILE_ATTRIBUTE_OFFLINE;
    if about.file_attributes() & elsewhere != 0 { 0 } else { about.len() }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::windows::fs::OpenOptionsExt;
    use std::path::PathBuf;
    use std::process::Command;

    /// A folder of the test, with the long names that Windows has for it.
    fn folder(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("vecdo-trash-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        fs::create_dir_all(&folder).unwrap();
        folder
    }

    #[test]
    fn a_file_and_a_folder_go_to_the_recycle_bin() {
        let here = folder("goes");
        let (file, inside) = (here.join("ဓာတ်ပုံ and more.txt"), here.join("folder"));
        fs::write(&file, "one").unwrap();
        fs::create_dir_all(inside.join("deep")).unwrap();
        fs::write(inside.join("deep").join("two.txt"), "two").unwrap();
        assert_eq!(recycle(file.as_os_str()), Ok(()));
        assert_eq!(recycle(inside.as_os_str()), Ok(()));
        assert!(!file.exists() && !inside.exists() && here.exists());
        assert!(recycle(file.as_os_str()).unwrap_err().contains("not there"));
        fs::remove_dir_all(&here).unwrap();
    }

    #[test]
    fn a_file_that_is_larger_than_the_recycle_bin_stays() {
        let here = folder("large");
        let file = here.join("film.mp4");
        fs::write(&file, "0123456789").unwrap();
        assert_eq!(recycle_below(file.as_os_str(), 10), Err(NOT_TAKEN.into()));
        assert_eq!(fs::read(&file).unwrap().len(), 10);
        let largest = largest_in_the_bin(file.as_os_str());
        assert!(largest > 1024 * 1024, "{largest}");
        assert_eq!(largest_in_the_bin(OsStr::new(r"C:\not there")), 0);
        assert_eq!(recycle_below(file.as_os_str(), 11), Ok(()));
        fs::remove_dir_all(&here).unwrap();
    }

    #[test]
    fn what_a_program_uses_stays_with_all_that_is_in_it() {
        let here = folder("used");
        let inside = here.join("folder");
        fs::create_dir(&inside).unwrap();
        fs::write(inside.join("other.txt"), "other").unwrap();
        // Opened without sharing it, as many programs do.
        let open = fs::OpenOptions::new().write(true).create(true).share_mode(0).open(inside.join("open.txt")).unwrap();
        let why = recycle(inside.as_os_str()).unwrap_err();
        assert!(inside.join("open.txt").exists() && inside.join("other.txt").exists(), "{why}");
        assert!(why.contains("a program still uses it"), "{why}");
        drop(open);
        assert_eq!(recycle(inside.as_os_str()), Ok(()));
        fs::remove_dir_all(&here).unwrap();
    }

    #[test]
    fn a_junction_goes_alone_and_its_size_is_not_that_of_the_folder() {
        let here = folder("junction");
        let (kept, link) = (here.join("kept"), here.join("link"));
        fs::create_dir(&kept).unwrap();
        fs::write(kept.join("mine.txt"), vec![1; 5000]).unwrap();
        assert!(Command::new("cmd").args(["/d", "/c", "mklink", "/J"]).arg(&link).arg(&kept).output().unwrap().status.success());
        assert_eq!(size(&kept), Ok(5000));
        assert!(size(&link).unwrap() < 5000);
        assert_eq!(size(&here), size(&link).map(|one| one + 5000));
        assert_eq!(recycle(link.as_os_str()), Ok(()));
        assert!(fs::symlink_metadata(&link).is_err());
        assert_eq!(fs::read(kept.join("mine.txt")).unwrap().len(), 5000);
        fs::remove_dir_all(&here).unwrap();
    }

    #[test]
    fn a_name_that_the_shell_reads_as_another_takes_neither() {
        let here = folder("names");
        let mut odd = OsString::from(r"\\?\");
        odd.push(here.join("notes."));
        fs::write(&odd, "odd").unwrap();
        fs::write(here.join("notes"), "mine").unwrap();
        assert!(recycle(here.join("notes.").as_os_str()).is_err());
        assert_eq!(fs::read_to_string(here.join("notes")).unwrap(), "mine");
        assert_eq!(fs::read_to_string(&odd).unwrap(), "odd");
        for other in ["notes", r"\\server\share\x", r"C:\", r"C:/x/y", r"C:\x:stream", "::{645FF040-5081-101B-9F08-00AA002F954E}"] {
            assert!(recycle(OsStr::new(other)).unwrap_err().contains("no whole path"), "{other}");
        }
        fs::remove_file(&odd).unwrap();
        fs::remove_dir_all(&here).unwrap();
    }
}
