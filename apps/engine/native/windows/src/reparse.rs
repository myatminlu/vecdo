//! The reparse tag of a path, without following it: `vecdo-windows reparse-tag <path>...`. An App Execution Alias of the
//! Microsoft Store, like pwsh.exe or winget.exe in %LOCALAPPDATA%\Microsoft\WindowsApps, has IO_REPARSE_TAG_APPEXECLINK.
//! Only CreateProcess outside a container knows how to start one; in the data guard it fails with Windows error 1920
//! (ERROR_CANT_ACCESS_FILE), so the engine never takes one as a program that the guard starts (platform.ts).

use std::ffi::c_void;
use std::mem::{size_of, zeroed};
use std::os::windows::ffi::OsStrExt;
use std::path::Path;
use std::ptr::{null, null_mut};

use windows_sys::Win32::Foundation::{
    CloseHandle, ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND, FALSE, GetLastError, INVALID_HANDLE_VALUE,
};
use windows_sys::Win32::Storage::FileSystem::{
    CreateFileW, FILE_ATTRIBUTE_REPARSE_POINT, FILE_ATTRIBUTE_TAG_INFO, FILE_FLAG_BACKUP_SEMANTICS,
    FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE,
    FileAttributeTagInfo, GetFileInformationByHandleEx, OPEN_EXISTING,
};

/// The tag of an App Execution Alias, IO_REPARSE_TAG_APPEXECLINK.
pub const APPEXECLINK: u32 = 0x8000_001B;

/// The reparse tag of a path: `Some(0)` for one that is no reparse point, `None` for one that is not there.
pub fn tag(path: &Path) -> Result<Option<u32>, String> {
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
    let handle = unsafe {
        CreateFileW(
            wide.as_ptr(),
            FILE_READ_ATTRIBUTES,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            null(),
            OPEN_EXISTING,
            FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS,
            null_mut(),
        )
    };
    if handle == INVALID_HANDLE_VALUE {
        let code = unsafe { GetLastError() };
        if code == ERROR_FILE_NOT_FOUND || code == ERROR_PATH_NOT_FOUND {
            return Ok(None);
        }
        return Err(format!("Could not open {}: Windows error {code}", path.display()));
    }
    let mut info: FILE_ATTRIBUTE_TAG_INFO = unsafe { zeroed() };
    let read = unsafe {
        GetFileInformationByHandleEx(
            handle,
            FileAttributeTagInfo,
            &mut info as *mut FILE_ATTRIBUTE_TAG_INFO as *mut c_void,
            size_of::<FILE_ATTRIBUTE_TAG_INFO>() as u32,
        )
    };
    let code = unsafe { GetLastError() };
    unsafe { CloseHandle(handle) };
    if read == FALSE {
        return Err(format!("Could not inspect {}: Windows error {code}", path.display()));
    }
    Ok(Some(if info.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0 { info.ReparseTag } else { 0 }))
}

/// One line per path: its tag like 0x8000001b, 0 for no reparse point, or "missing".
pub fn print(paths: &[std::ffi::OsString]) -> Result<(), String> {
    for path in paths {
        match tag(Path::new(path))? {
            Some(tag) => println!("{tag:#x}"),
            None => println!("missing"),
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_of_the_system_is_no_reparse_point_and_a_missing_one_is_missing() {
        let system = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
        let cmd = Path::new(&system).join("System32").join("cmd.exe");
        assert_eq!(tag(&cmd), Ok(Some(0)));
        assert_eq!(tag(&Path::new(&system).join("no-such-file-of-vecdo.exe")), Ok(None));
    }

    #[test]
    fn an_alias_of_the_store_has_its_tag() {
        // Not on every runner: only where the Store has put winget.
        let Ok(local) = std::env::var("LOCALAPPDATA") else { return };
        let alias = Path::new(&local).join("Microsoft").join("WindowsApps").join("winget.exe");
        if let Ok(Some(tag)) = tag(&alias) {
            assert_eq!(tag, APPEXECLINK);
        }
    }
}
