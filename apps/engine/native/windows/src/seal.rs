//! Sets Windows Mandatory Integrity Labels on the engine's secret files and folders (`vecdo-windows seal`).
//!
//! Microsoft Execution Containers run agents at `Low` integrity, while Windows services like BITS upload files using
//! the user's token outside the container's filesystem filter. Marking `engine.json` and secret files/folders with
//! `Medium` + `NO_READ_UP` (`S:(ML;;NR;;;ME)` / `S:(ML;;NWNR;;;ME)`) keeps `Low` integrity processes and BITS from
//! reading or adding them without restricting `Medium` host reads by Vecdo itself.

use std::ffi::{OsStr, OsString};
use std::mem::zeroed;
use std::os::windows::ffi::OsStrExt;
use std::path::Path;
use std::ptr::{null, null_mut};

use windows_sys::Win32::Foundation::{
    CloseHandle, ERROR_ACCESS_DENIED, ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND, ERROR_SUCCESS, FALSE, GetLastError,
    INVALID_HANDLE_VALUE, LocalFree,
};
use windows_sys::Win32::Security::Authorization::{
    ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1, SE_FILE_OBJECT, SetNamedSecurityInfoW,
    SetSecurityInfo,
};
use windows_sys::Win32::Security::{
    ACL, GetSecurityDescriptorSacl, LABEL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR,
};
use windows_sys::Win32::Storage::FileSystem::{
    BY_HANDLE_FILE_INFORMATION, CreateFileW, FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT,
    FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES, FILE_SHARE_DELETE,
    FILE_SHARE_READ, FILE_SHARE_WRITE, GetFileInformationByHandle, OPEN_EXISTING, READ_CONTROL, SYNCHRONIZE,
    WRITE_OWNER,
};

/// How strictly a sealed path blocks Low-integrity access.
#[derive(Clone, Copy)]
pub enum Mode {
    /// Medium + NO_WRITE_UP + NO_READ_UP: for engine.json, seal.key, private/, turn-keys/, guard/.
    Closed,
    /// Medium + NO_READ_UP (no NO_WRITE_UP): for accounts/, so an agent in MXC can write its own open account folder.
    Private,
}

impl Mode {
    fn file_sddl(self) -> &'static str {
        match self {
            Self::Closed => "S:(ML;;NWNR;;;ME)",
            Self::Private => "S:(ML;;NR;;;ME)",
        }
    }

    fn dir_sddl(self) -> &'static str {
        match self {
            Self::Closed => "S:(ML;OICI;NWNR;;;ME)",
            Self::Private => "S:(ML;OICI;NR;;;ME)",
        }
    }
}

struct ParsedSacl {
    sd: PSECURITY_DESCRIPTOR,
    sacl: *mut ACL,
}

impl ParsedSacl {
    fn from_sddl(sddl: &str) -> Result<Self, String> {
        let wide: Vec<u16> = OsStr::new(sddl).encode_wide().chain(std::iter::once(0)).collect();
        let mut sd: PSECURITY_DESCRIPTOR = null_mut();
        let mut size: u32 = 0;
        let converted = unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(wide.as_ptr(), SDDL_REVISION_1, &mut sd, &mut size)
        };
        if converted == FALSE || sd.is_null() {
            return Err(format!("Could not parse SDDL {sddl}: Windows error {}", unsafe {
                GetLastError()
            }));
        }
        let mut present = FALSE;
        let mut sacl: *mut ACL = null_mut();
        let mut defaulted = FALSE;
        let got = unsafe { GetSecurityDescriptorSacl(sd, &mut present, &mut sacl, &mut defaulted) };
        if got == FALSE || present == FALSE || sacl.is_null() {
            unsafe { LocalFree(sd) };
            return Err(format!("Could not extract SACL from {sddl}: Windows error {}", unsafe {
                GetLastError()
            }));
        }
        Ok(Self { sd, sacl })
    }
}

impl Drop for ParsedSacl {
    fn drop(&mut self) {
        if !self.sd.is_null() {
            unsafe { LocalFree(self.sd) };
        }
    }
}

/// Applies the Mandatory Integrity Label of `mode` to each existing path in `paths`, descending directories without
/// ever following symlinks or junctions. Missing paths are skipped cleanly.
pub fn apply(mode: Mode, paths: &[OsString]) -> Result<(), String> {
    let file_sacl = ParsedSacl::from_sddl(mode.file_sddl())?;
    let dir_sacl = ParsedSacl::from_sddl(mode.dir_sddl())?;
    for path in paths {
        apply_one(Path::new(path), &file_sacl, &dir_sacl)?;
    }
    Ok(())
}

fn apply_one(path: &Path, file_sacl: &ParsedSacl, dir_sacl: &ParsedSacl) -> Result<(), String> {
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
    let handle = unsafe {
        CreateFileW(
            wide.as_ptr(),
            READ_CONTROL | WRITE_OWNER | FILE_READ_ATTRIBUTES | SYNCHRONIZE,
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
            return Ok(());
        }
        return Err(format!("Could not open {}: Windows error {code}", path.display()));
    }

    let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { zeroed() };
    if unsafe { GetFileInformationByHandle(handle, &mut info) } == FALSE {
        let code = unsafe { GetLastError() };
        unsafe { CloseHandle(handle) };
        return Err(format!("Could not inspect {}: Windows error {code}", path.display()));
    }
    if (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
        unsafe { CloseHandle(handle) };
        return Ok(());
    }

    let is_dir = (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0;
    let sacl = if is_dir { dir_sacl.sacl } else { file_sacl.sacl };
    let mut rc = unsafe {
        SetSecurityInfo(
            handle,
            SE_FILE_OBJECT,
            LABEL_SECURITY_INFORMATION,
            null_mut(),
            null_mut(),
            null(),
            sacl,
        )
    };
    if rc == ERROR_ACCESS_DENIED {
        // Fall back to SetNamedSecurityInfoW if ntmarta rejects handle-based LABEL_SECURITY_INFORMATION;
        // `handle` already confirmed this path is not a reparse point and holds it open.
        rc = unsafe {
            SetNamedSecurityInfoW(
                wide.as_ptr(),
                SE_FILE_OBJECT,
                LABEL_SECURITY_INFORMATION,
                null_mut(),
                null_mut(),
                null(),
                sacl,
            )
        };
    }
    unsafe { CloseHandle(handle) };
    if rc != ERROR_SUCCESS {
        return Err(format!("Could not label {}: Windows error {rc}", path.display()));
    }

    if is_dir {
        let entries = match std::fs::read_dir(path) {
            Ok(entries) => entries,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(format!("Could not list {}: {error}", path.display())),
        };
        for entry in entries {
            let entry = match entry {
                Ok(entry) => entry,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
                Err(error) => return Err(format!("Could not read entry in {}: {error}", path.display())),
            };
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_symlink() {
                continue;
            }
            apply_one(&entry.path(), file_sacl, dir_sacl)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seals_files_folders_and_skips_missing_paths() {
        let root = std::env::temp_dir().join(format!("vecdo-seal-test-{}", std::process::id()));
        let dir = root.join("nested");
        let file_a = root.join("engine.json");
        let file_b = dir.join("auth.json");
        let missing = root.join("does-not-exist");

        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(&file_a, b"secret").unwrap();
        std::fs::write(&file_b, b"login").unwrap();

        apply(Mode::Closed, &[file_a.as_os_str().to_os_string(), missing.into_os_string()]).unwrap();
        apply(Mode::Private, &[dir.as_os_str().to_os_string()]).unwrap();

        let _ = std::fs::remove_dir_all(&root);
    }
}
