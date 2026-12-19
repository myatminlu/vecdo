//! How programs in the guard reach the network: through the proxy of the engine on this computer, whose address the
//! guard gives them in VECDO_PROXY and HTTPS_PROXY (guard.rs). Most programs read HTTPS_PROXY themselves. ssh does not,
//! so the guard starts it through `ssh` below, which gives it `tunnel` as its ProxyCommand.

use std::ffi::{OsStr, OsString};
use std::io::{Read, Write};
use std::net::{Shutdown, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, exit};

/// The most that the proxy says before the connection is there.
const MOST_HEAD: usize = 16 * 1024;

/// `vecdo-windows tunnel <host> <port>`: a connection to `host`:`port` through the proxy of the engine, on stdin and
/// stdout, as ssh wants its ProxyCommand.
pub fn tunnel(host: &str, port: &str) -> Result<(), String> {
    let proxy = std::env::var("VECDO_PROXY").map_err(|_| "Vecdo gave no proxy to reach the network through".to_owned())?;
    let mut stream = TcpStream::connect(&proxy).map_err(|error| format!("Could not reach the proxy of Vecdo: {error}"))?;
    let target = authority(host, port);
    write!(stream, "CONNECT {target} HTTP/1.1\r\nHost: {target}\r\n\r\n").map_err(|error| error.to_string())?;
    let head = read_head(&mut stream)?;
    let status = head.lines().next().unwrap_or_default();
    if status.split_whitespace().nth(1) != Some("200") {
        return Err(format!("Vecdo did not connect to {target}: {status}"));
    }
    let mut from = stream.try_clone().map_err(|error| error.to_string())?;
    // What comes from the server goes out at once, as ssh waits for it, never held back until a line is full.
    let back = std::thread::spawn(move || {
        let mut out = std::io::stdout().lock();
        let _ = pass(&mut from, &mut out);
    });
    let _ = pass(&mut std::io::stdin().lock(), &mut stream);
    let _ = stream.shutdown(Shutdown::Write);
    let _ = back.join();
    Ok(())
}

/// `host:port` as CONNECT names it, an address of IPv6 in brackets.
pub fn authority(host: &str, port: &str) -> String {
    if host.contains(':') && !host.starts_with('[') { format!("[{host}]:{port}") } else { format!("{host}:{port}") }
}

/// The answer of the proxy up to its empty line, read a byte at a time, so that nothing of the server is read with it.
fn read_head(stream: &mut TcpStream) -> Result<String, String> {
    let mut head = Vec::new();
    let mut byte = [0u8; 1];
    while !head.ends_with(b"\r\n\r\n") {
        if head.len() > MOST_HEAD {
            return Err("The proxy of Vecdo said too much".into());
        }
        match stream.read(&mut byte) {
            Ok(0) => return Err("The proxy of Vecdo closed the connection".into()),
            Ok(_) => head.push(byte[0]),
            Err(error) => return Err(error.to_string()),
        }
    }
    Ok(String::from_utf8_lossy(&head).into_owned())
}

fn pass(from: &mut impl Read, to: &mut impl Write) -> std::io::Result<()> {
    let mut buffer = [0u8; 16 * 1024];
    loop {
        let read = from.read(&mut buffer)?;
        if read == 0 {
            return Ok(());
        }
        to.write_all(&buffer[..read])?;
        to.flush()?;
    }
}

/// ssh.exe in the guard: this helper, which the engine copies as ssh.exe into a folder at the start of PATH there, and
/// which git starts as its ssh. It runs the user's own ssh for git, which the engine gives in VECDO_SSH, else the ssh
/// that would have run, the first other one on PATH, with `tunnel` as its ProxyCommand, and ends as it ends.
pub fn ssh(arguments: &[OsString]) -> ! {
    let own = std::env::current_exe().ok().and_then(|exe| exe.parent().map(Path::to_path_buf));
    let path = std::env::var_os("PATH").unwrap_or_default();
    let windows = std::env::var_os("SystemRoot").map(|root| Path::new(&root).join("System32\\OpenSSH\\ssh.exe"));
    let chosen = std::env::var_os("VECDO_SSH").map(|command| words(&command.to_string_lossy())).unwrap_or_default();
    let (program, options) = match chosen.split_first() {
        // Not this one again, by its name on PATH or by its folder.
        Some((program, options)) if !is_own(Path::new(program), own.as_deref()) => (Some(PathBuf::from(program)), options),
        Some((_, options)) => (other_ssh(&path, own.as_deref(), windows.as_deref()), options),
        None => (other_ssh(&path, own.as_deref(), windows.as_deref()), &[][..]),
    };
    let Some(real) = program else {
        eprintln!("ssh: there is no ssh on PATH");
        exit(127)
    };
    let mut command = Command::new(real);
    if let Some(helper) = std::env::var_os("VECDO_HELPER") {
        command.arg("-o").arg(proxy_command(&helper));
    }
    match command.args(options).args(arguments).status() {
        Ok(status) => exit(status.code().unwrap_or(255)),
        Err(error) => {
            eprintln!("ssh: {error}");
            exit(255)
        }
    }
}

/// Whether `program` would start this ssh of the guard: ssh by its name only, which PATH leads here, or a path in `own`.
pub fn is_own(program: &Path, own: Option<&Path>) -> bool {
    let named = program.parent().is_none_or(|folder| folder.as_os_str().is_empty());
    let stem = program.file_stem().map(|stem| stem.to_string_lossy().to_lowercase());
    if named {
        return stem.as_deref() == Some("ssh");
    }
    let plain = |path: &Path| path.to_string_lossy().replace('/', "\\").trim_end_matches('\\').to_lowercase();
    own.zip(program.parent()).is_some_and(|(own, folder)| plain(own) == plain(folder))
}

/// The words of an ssh command for git, as sh splits them, but without sh: by spaces, with what is in '' or "" kept
/// whole. A backslash stays as it is, as in the paths of Windows.
pub fn words(command: &str) -> Vec<String> {
    let mut found = Vec::new();
    let mut word = String::new();
    let mut started = false;
    let mut quote: Option<char> = None;
    for letter in command.chars() {
        match quote {
            Some(closing) if letter == closing => quote = None,
            Some(_) => word.push(letter),
            None if letter == '\'' || letter == '"' => {
                quote = Some(letter);
                started = true;
            }
            None if letter.is_whitespace() => {
                if started {
                    found.push(std::mem::take(&mut word));
                    started = false;
                }
            }
            None => {
                word.push(letter);
                started = true;
            }
        }
    }
    if started {
        found.push(word);
    }
    found
}

/// The ProxyCommand of ssh with `helper`, which ssh's of Windows and of Git both start, also from a path with spaces.
pub fn proxy_command(helper: &OsStr) -> OsString {
    let mut option = OsString::from("ProxyCommand=\"");
    option.push(helper);
    option.push("\" tunnel %h %p");
    option
}

/// The ssh that would have run: the first ssh.exe on `path` but this one in `own`. One of MSYS or Cygwin, like the ssh
/// of Git, which git puts first on PATH for the programs that it starts, runs in the guard only with a Git for Windows of
/// 2.98 or later, so another one on `path` goes before it, then that of Windows, `windows`, where it is there.
pub fn other_ssh(path: &OsStr, own: Option<&Path>, windows: Option<&Path>) -> Option<PathBuf> {
    let same = |a: &Path, b: &Path| {
        let plain = |path: &Path| path.to_string_lossy().trim_end_matches(['\\', '/']).to_lowercase();
        plain(a) == plain(b)
    };
    let found: Vec<PathBuf> = std::env::split_paths(path)
        .filter(|folder| !own.is_some_and(|own| same(folder, own)))
        .map(|folder| folder.join("ssh.exe"))
        .filter(|file| file.is_file())
        .collect();
    let posix = |file: &Path| {
        file.parent().is_some_and(|folder| ["msys-2.0.dll", "cygwin1.dll"].iter().any(|dll| folder.join(dll).is_file()))
    };
    found
        .iter()
        .find(|file| !posix(file))
        .cloned()
        .or_else(|| windows.filter(|file| file.is_file()).map(Path::to_path_buf))
        .or_else(|| found.first().cloned())
}

/// `vecdo-windows network-check`, in the guard: ends with 0 when the transfer service of Windows, which downloads and
/// uploads for programs, refuses this one, as it should for a program without a network of its own.
#[cfg(windows)]
pub fn network_check() -> ! {
    use windows_sys::Win32::System::Com::{CLSCTX_LOCAL_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx};
    use windows_sys::core::{GUID, IID_IUnknown};
    // BackgroundCopyManager, the class of the Background Intelligent Transfer Service.
    const TRANSFERS: GUID = GUID::from_u128(0x4991d34b_80a1_4291_83b6_3328366b9097);
    unsafe {
        CoInitializeEx(std::ptr::null(), COINIT_MULTITHREADED as u32);
        let mut found: *mut core::ffi::c_void = std::ptr::null_mut();
        let result = CoCreateInstance(&TRANSFERS, std::ptr::null_mut(), CLSCTX_LOCAL_SERVER, &IID_IUnknown, &mut found);
        // It ends now, which lets go of what it got.
        if result >= 0 {
            eprintln!("The transfer service of Windows let a program in the guard in");
            exit(1)
        }
        exit(0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_address_of_ipv6_is_in_brackets() {
        assert_eq!(authority("github.com", "22"), "github.com:22");
        assert_eq!(authority("fe80::1", "22"), "[fe80::1]:22");
        assert_eq!(authority("[::1]", "22"), "[::1]:22");
    }

    #[test]
    fn the_proxy_command_names_the_helper_in_quotes() {
        let helper = OsStr::new("C:\\Users\\A Friend\\AppData\\Local\\Programs\\Vecdo\\vecdo-windows.exe");
        assert_eq!(
            proxy_command(helper),
            OsString::from(
                "ProxyCommand=\"C:\\Users\\A Friend\\AppData\\Local\\Programs\\Vecdo\\vecdo-windows.exe\" tunnel %h %p"
            )
        );
    }

    #[test]
    fn the_ssh_command_of_the_user_is_split_like_sh_does_without_it() {
        assert_eq!(words("C:/Windows/System32/OpenSSH/ssh.exe"), ["C:/Windows/System32/OpenSSH/ssh.exe"]);
        assert_eq!(
            words("\"C:\\Program Files\\OpenSSH\\ssh.exe\" -i  '~/.ssh/work key' -o IdentitiesOnly=yes"),
            ["C:\\Program Files\\OpenSSH\\ssh.exe", "-i", "~/.ssh/work key", "-o", "IdentitiesOnly=yes"]
        );
        assert_eq!(words("ssh ''"), ["ssh", ""]);
        assert!(words("   ").is_empty());
    }

    #[test]
    fn the_ssh_of_the_guard_never_runs_itself() {
        let own = Path::new("C:\\Users\\friend\\vecdo\\bin");
        assert!(is_own(Path::new("ssh"), Some(own)));
        assert!(is_own(Path::new("SSH.exe"), Some(own)));
        assert!(is_own(Path::new("C:/Users/friend/vecdo/bin/ssh.exe"), Some(own)));
        assert!(!is_own(Path::new("C:/Windows/System32/OpenSSH/ssh.exe"), Some(own)));
        assert!(!is_own(Path::new("plink"), Some(own)));
    }

    #[test]
    fn the_ssh_that_runs_is_the_first_other_one_on_path() {
        let base = std::env::temp_dir().join(format!("vecdo-ssh-{}", std::process::id()));
        let own = base.join("bin");
        let system = base.join("OpenSSH");
        for folder in [&own, &system] {
            std::fs::create_dir_all(folder).unwrap();
            std::fs::write(folder.join("ssh.exe"), b"").unwrap();
        }
        let empty = base.join("empty");
        std::fs::create_dir_all(&empty).unwrap();
        let path = std::env::join_paths([&own, &empty, &system]).unwrap();
        assert_eq!(other_ssh(&path, Some(&own), None), Some(system.join("ssh.exe")));
        assert_eq!(other_ssh(&path, Some(&system), None), Some(own.join("ssh.exe")));
        assert_eq!(other_ssh(&std::env::join_paths([&own]).unwrap(), Some(&own), None), None);
        // The ssh of Git, first on PATH as git puts it: another one goes before it, else that of Windows, else it.
        let git = base.join("usr-bin");
        std::fs::create_dir_all(&git).unwrap();
        std::fs::write(git.join("ssh.exe"), b"").unwrap();
        std::fs::write(git.join("msys-2.0.dll"), b"").unwrap();
        let windows = system.join("ssh.exe");
        let path = std::env::join_paths([&own, &git, &system]).unwrap();
        assert_eq!(other_ssh(&path, Some(&own), None), Some(system.join("ssh.exe")));
        let path = std::env::join_paths([&own, &git]).unwrap();
        assert_eq!(other_ssh(&path, Some(&own), Some(&windows)), Some(windows.clone()));
        assert_eq!(other_ssh(&path, Some(&own), Some(&base.join("none.exe"))), Some(git.join("ssh.exe")));
        std::fs::remove_dir_all(&base).unwrap();
    }
}
