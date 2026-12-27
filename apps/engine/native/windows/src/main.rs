//! What the engine of Vecdo cannot do on Windows with Node.js alone.
//!
//! `vecdo-windows run -- <program> [<argument>...]`
//! `vecdo-windows run --line <command line>`
//!     Starts the program in a job of its own, which ends everything that the program starts when this helper ends, and
//!     ends with the exit code of the program. The engine stops an agent by asking this helper to (`stop`) and then by
//!     ending it, and when the engine itself ends, Node.js ends this helper, so that no agent goes on alone. `--line`
//!     takes the command line as it is, for `cmd.exe /d /s /c "…"`, which reads its line in its own way.
//!
//! `vecdo-windows stop <pid>`
//!     Asks the helper with that number, which runs a program in its job, to stop it politely (stop.rs): it sends
//!     Ctrl+C to the consoles of the job, so that a git takes its lock away, and ends the job for sure two seconds
//!     later. Ends with 1 when there is no such helper, and the engine then ends it at once.
//!
//! `vecdo-windows run --guard <policy file> -- <program> [<argument>...]`
//!     The same in the data guard (guard.rs): the program may write only the folders that the policy names.
//!
//! `vecdo-windows guard-check`
//!     Ends with 0 when this Windows has the data guard, and else says why and ends with 1.
//!
//! `vecdo-windows tunnel <host> <port>`
//!     In the guard: a connection to the host through the proxy of the engine, on stdin and stdout, as the ProxyCommand
//!     of ssh (net.rs). Copied as ssh.exe, this helper is the ssh of the guard, which starts the real one with it.
//!
//! `vecdo-windows awake`
//!     Keeps Windows from sleeping while it runs. The engine ends it when nothing has to stay awake any more.
//!
//! `vecdo-windows seal closed|private <path>...`
//!     Sets Windows Mandatory Integrity Labels (`Medium` + `NO_READ_UP`, with `NO_WRITE_UP` for `closed`) on the
//!     engine's secret files and folders so Low-integrity containers and services like BITS cannot read them.
//!
//! `vecdo-windows holders <folder>`
//!     The programs that hold a folder, which Windows then neither moves nor removes: one line of JSON for each
//!     (holders.rs). The engine names them when a task or a project cannot go.
//!
//! `vecdo-windows trash <path>`
//!     Moves a file or a folder to the Recycle Bin, never away for good (trash.rs), or says why it did not.
//!
//! `vecdo-windows size <path>`
//!     How many bytes a file or a folder has.
//!
//! `vecdo-windows secret get <name>`, `secret set <name>`, `secret delete <name>`
//!     A secret of the user in the Credential Manager of Windows, as "Vecdo/<name>", or with the prefix that
//!     `VECDO_SECRETS` names. `set` reads it from stdin, so that no other program sees it in the arguments, and `get`
//!     writes it to stdout. `get` of one that is not there ends with 2. A secret has at most 2,560 bytes, as Windows
//!     allows.

mod guard;
mod holders;
mod net;
mod reparse;
mod seal;
mod stop;
mod trash;

use std::ffi::{OsStr, OsString};
use std::io::{Read, Write};
use std::mem::{size_of, zeroed};
use std::os::windows::ffi::OsStrExt;
use std::process::exit;
use std::ptr::{null, null_mut};

use windows_sys::Win32::Foundation::{
    CloseHandle, ERROR_NOT_FOUND, FALSE, GetLastError, HANDLE, TRUE, WAIT_OBJECT_0,
};
use windows_sys::Win32::Security::Credentials::{
    CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC, CREDENTIALW, CredDeleteW, CredFree, CredReadW, CredWriteW,
};
use windows_sys::Win32::System::Console::{GetStdHandle, STD_ERROR_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION,
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
    SetInformationJobObject,
};
use windows_sys::Win32::System::Power::{ES_CONTINUOUS, ES_SYSTEM_REQUIRED, SetThreadExecutionState};
use windows_sys::Win32::System::Threading::{
    CREATE_NO_WINDOW, CREATE_SUSPENDED, CREATE_UNICODE_ENVIRONMENT, CreateProcessW, GetExitCodeProcess, INFINITE,
    PROCESS_INFORMATION, ResumeThread, STARTF_USESTDHANDLES, STARTUPINFOW, Sleep, TerminateProcess,
    WaitForSingleObject,
};

/// The most that the Credential Manager keeps of one secret: CRED_MAX_CREDENTIAL_BLOB_SIZE.
const MOST_BYTES: usize = 5 * 512;
const QUOTE: u16 = b'"' as u16;
const BACKSLASH: u16 = b'\\' as u16;

fn main() {
    let arguments: Vec<OsString> = std::env::args_os().skip(1).collect();
    // Copied as ssh.exe for the guard, it is ssh there.
    let name = std::env::current_exe().ok().and_then(|exe| exe.file_stem().map(|stem| stem.to_string_lossy().into_owned()));
    if name.is_some_and(|name| name.eq_ignore_ascii_case("ssh")) {
        net::ssh(&arguments)
    }
    let words: Vec<String> = arguments.iter().map(|word| word.to_string_lossy().into_owned()).collect();
    match words.iter().map(String::as_str).collect::<Vec<_>>().as_slice() {
        ["run", "--line", line] => run(wide(OsStr::new(line))),
        ["run", "--guard", file, "--", ..] if arguments.len() > 4 => guarded(file, &arguments[4..]),
        ["guard-check"] => match guard::check() {
            Ok(()) => exit(0),
            Err(why) => fail(&why),
        },
        ["network-check"] => net::network_check(),
        ["tunnel", host, port] => match net::tunnel(host, port) {
            Ok(()) => exit(0),
            Err(why) => fail(&why),
        },
        ["run", "--", ..] if arguments.len() > 2 => run(command_line(&arguments[2..])),
        ["stop", pid] => stop::ask(pid),
        ["awake"] => awake(),
        ["seal", "closed", ..] if arguments.len() > 2 => seal_paths(seal::Mode::Closed, &arguments[2..]),
        ["seal", "private", ..] if arguments.len() > 2 => seal_paths(seal::Mode::Private, &arguments[2..]),
        ["secret", "get", name] => secret_get(name),
        ["secret", "set", name] => secret_set(name),
        ["secret", "delete", name] => secret_delete(name),
        ["trash", _] => match trash::recycle(&arguments[1]) {
            Ok(()) => exit(0),
            Err(why) => fail(&why),
        },
        ["size", _] => match trash::size(arguments[1].as_ref()) {
            Ok(bytes) => {
                println!("{bytes}");
                exit(0)
            }
            Err(why) => fail(&why),
        },
        ["holders", _] => match holders::print(&arguments[1]) {
            Ok(()) => exit(0),
            Err(why) => fail(&why),
        },
        ["reparse-tag", ..] if arguments.len() > 1 => match reparse::print(&arguments[1..]) {
            Ok(()) => exit(0),
            Err(why) => fail(&why),
        },
        _ => fail("Usage: vecdo-windows run -- <program> [<argument>...] | run --line <command line> | stop <pid> | tunnel <host> <port> | awake | seal closed|private <path>... | secret get|set|delete <name> | holders <folder> | trash <path> | size <path> | reparse-tag <path>..."),
    }
}

fn seal_paths(mode: seal::Mode, paths: &[OsString]) -> ! {
    match seal::apply(mode, paths) {
        Ok(()) => exit(0),
        Err(why) => fail(&why),
    }
}

fn fail(message: &str) -> ! {
    eprintln!("{message}");
    exit(1)
}

/// The text with a 0 at its end, as Windows reads it.
fn wide(text: &OsStr) -> Vec<u16> {
    text.encode_wide().chain(std::iter::once(0)).collect()
}

/// The arguments as one command line that a program reads back as the same arguments, by the rules of Windows.
fn command_line(arguments: &[OsString]) -> Vec<u16> {
    let mut line: Vec<u16> = Vec::new();
    for (index, argument) in arguments.iter().enumerate() {
        if index > 0 {
            line.push(b' ' as u16);
        }
        quote(argument, &mut line);
    }
    line.push(0);
    line
}

fn quote(argument: &OsStr, line: &mut Vec<u16>) {
    let text: Vec<u16> = argument.encode_wide().collect();
    let plain = !text.is_empty() && !text.iter().any(|&c| c == b' ' as u16 || c == b'\t' as u16 || c == QUOTE);
    if plain {
        line.extend(text);
        return;
    }
    line.push(QUOTE);
    let mut backslashes = 0;
    for &c in &text {
        if c == BACKSLASH {
            backslashes += 1;
            continue;
        }
        // Backslashes count only before a quote: there each one is doubled, and the quote gets one of its own.
        let times = if c == QUOTE { backslashes * 2 + 1 } else { backslashes };
        line.extend(std::iter::repeat_n(BACKSLASH, times));
        backslashes = 0;
        line.push(c);
    }
    line.extend(std::iter::repeat_n(BACKSLASH, backslashes * 2));
    line.push(QUOTE);
}

/// Runs the program in the data guard with the policy in `file`, which the engine wrote.
fn guarded(file: &str, arguments: &[OsString]) -> ! {
    let read = std::fs::read_to_string(file).map(|text| serde_json::from_str::<guard::Policy>(&text));
    // The engine wrote it for this start only.
    let _ = std::fs::remove_file(file);
    let policy = match read {
        Ok(Ok(policy)) => policy,
        _ => fail("Could not read the policy of the guard"),
    };
    let line = command_line(arguments);
    // In the job of another helper, which sends Ctrl+C to the consoles of its job when it is asked to stop (stop.rs):
    // what runs in the guard hears it, and this helper stays until that has ended.
    stop::heard_by_programs();
    stop::stay_through();
    match guard::run(String::from_utf16_lossy(&line[..line.len() - 1]), &policy) {
        Ok(code) => exit(code as i32),
        Err(why) => fail(&format!("Could not start the program in the guard: {why}")),
    }
}

/// Starts the program paused, puts it into a job that ends all of it with this helper, lets it run and waits for it,
/// or until it is asked to stop (stop.rs).
fn run(mut line: Vec<u16>) -> ! {
    unsafe {
        // Before the program runs, so that the helper can be asked for as long as there is something to stop.
        let asked = stop::listen();
        stop::heard_by_programs();
        let job = CreateJobObjectW(null(), null());
        if job.is_null() {
            fail("Could not make a job");
        }
        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = zeroed();
        // No breakaway is allowed: what the program starts stays in the job.
        limits.BasicLimitInformation.LimitFlags =
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION;
        let set = SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &limits as *const _ as *const _,
            size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        );
        if set == FALSE {
            fail("Could not set up the job");
        }

        let mut startup: STARTUPINFOW = zeroed();
        startup.cb = size_of::<STARTUPINFOW>() as u32;
        // The pipes of the engine go straight to the program.
        startup.dwFlags = STARTF_USESTDHANDLES;
        startup.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
        startup.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
        startup.hStdError = GetStdHandle(STD_ERROR_HANDLE);
        let mut started: PROCESS_INFORMATION = zeroed();
        let created = CreateProcessW(
            null(),
            line.as_mut_ptr(),
            null(),
            null(),
            TRUE,
            // No window of a console for a program of the console: the engine has none to share.
            CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT | CREATE_NO_WINDOW,
            null(),
            null(),
            &startup,
            &mut started,
        );
        if created == FALSE {
            let code = GetLastError();
            // Only the program: its arguments can be pages of settings, and hold what nobody should read in a chat.
            eprintln!("Could not start {}: Windows error {code}", program_of(&line[..line.len() - 1]));
            // Like a program that is not there, which Node.js reports as ENOENT.
            exit(if code == 2 || code == 3 { 127 } else { 1 });
        }
        if AssignProcessToJobObject(job, started.hProcess) == FALSE {
            TerminateProcess(started.hProcess, 1);
            fail("Could not put the program into its job");
        }
        ResumeThread(started.hThread);
        CloseHandle(started.hThread);

        if stop::asked_before_end(started.hProcess, asked) {
            stop::politely(job);
        }
        let code = code_of(started.hProcess);
        // Closing the job ends what the program left running, and all of it when it did not end after it was asked to.
        CloseHandle(job);
        exit(code as i32)
    }
}

/// The program of a command line as it stands there, with its quotes when it has any.
fn program_of(line: &[u16]) -> String {
    let quoted = line.first() == Some(&QUOTE);
    let end = if quoted {
        line.iter().skip(1).position(|&c| c == QUOTE).map(|at| at + 2)
    } else {
        line.iter().position(|&c| c == b' ' as u16 || c == b'\t' as u16)
    };
    String::from_utf16_lossy(&line[..end.unwrap_or(line.len())])
}

/// The exit code of a program that has ended, 1 of one that still runs and is ended with its job.
unsafe fn code_of(process: HANDLE) -> u32 {
    unsafe {
        let mut code: u32 = 1;
        let ended = WaitForSingleObject(process, 0) == WAIT_OBJECT_0;
        if !ended || GetExitCodeProcess(process, &mut code) == FALSE {
            code = 1;
        }
        CloseHandle(process);
        code
    }
}

fn awake() -> ! {
    unsafe {
        SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED);
        loop {
            Sleep(INFINITE);
        }
    }
}

/// "Vecdo/<name>", or with the prefix in `VECDO_SECRETS`, which keeps those of tests apart.
fn target(name: &str) -> Vec<u16> {
    let prefix = std::env::var("VECDO_SECRETS").unwrap_or_else(|_| "Vecdo".to_owned());
    if prefix.is_empty() || !prefix.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        fail("VECDO_SECRETS has letters, digits, - and _ only");
    }
    wide(OsStr::new(&format!("{prefix}/{name}")))
}

fn secret_get(name: &str) -> ! {
    unsafe {
        let mut found: *mut CREDENTIALW = null_mut();
        if CredReadW(target(name).as_ptr(), CRED_TYPE_GENERIC, 0, &mut found) == FALSE {
            exit(if GetLastError() == ERROR_NOT_FOUND { 2 } else { 1 });
        }
        let blob = std::slice::from_raw_parts((*found).CredentialBlob, (*found).CredentialBlobSize as usize);
        let written = std::io::stdout().write_all(blob).and_then(|()| std::io::stdout().flush());
        CredFree(found as *const _);
        exit(if written.is_ok() { 0 } else { 1 })
    }
}

fn secret_set(name: &str) -> ! {
    let mut secret = Vec::new();
    if std::io::stdin().read_to_end(&mut secret).is_err() {
        fail("Could not read the secret");
    }
    if secret.len() > MOST_BYTES {
        fail("The secret is longer than Windows keeps");
    }
    let mut target = target(name);
    let mut user = wide(OsStr::new(name));
    unsafe {
        let mut credential: CREDENTIALW = zeroed();
        credential.Type = CRED_TYPE_GENERIC;
        credential.TargetName = target.as_mut_ptr();
        credential.UserName = user.as_mut_ptr();
        credential.CredentialBlobSize = secret.len() as u32;
        credential.CredentialBlob = secret.as_mut_ptr();
        // On this computer only, for this user, also after the next login.
        credential.Persist = CRED_PERSIST_LOCAL_MACHINE;
        if CredWriteW(&credential, 0) == FALSE {
            fail(&format!("The Credential Manager did not take the secret: Windows error {}", GetLastError()));
        }
    }
    exit(0)
}

fn secret_delete(name: &str) -> ! {
    unsafe {
        if CredDeleteW(target(name).as_ptr(), CRED_TYPE_GENERIC, 0) == FALSE && GetLastError() != ERROR_NOT_FOUND {
            fail(&format!("Could not remove the secret: Windows error {}", GetLastError()));
        }
    }
    exit(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(arguments: &[&str]) -> String {
        let owned: Vec<OsString> = arguments.iter().map(OsString::from).collect();
        let wide = command_line(&owned);
        String::from_utf16(&wide[..wide.len() - 1]).unwrap()
    }

    #[test]
    fn only_the_program_of_a_line_is_told_when_it_did_not_start() {
        let program = |arguments: &[&str]| {
            let owned: Vec<OsString> = arguments.iter().map(OsString::from).collect();
            let wide = command_line(&owned);
            program_of(&wide[..wide.len() - 1])
        };
        assert_eq!(program(&["C:\\bin\\claude.exe", "--settings", "{\"a\":\"b c\"}"]), "C:\\bin\\claude.exe");
        assert_eq!(program(&["C:\\Program Files\\x.exe", "-p"]), "\"C:\\Program Files\\x.exe\"");
        assert_eq!(program(&["claude.exe"]), "claude.exe");
    }

    #[test]
    fn arguments_come_back_as_they_were() {
        assert_eq!(line(&["claude.exe", "-p"]), "claude.exe -p");
        assert_eq!(line(&["C:\\Program Files\\x.exe", ""]), "\"C:\\Program Files\\x.exe\" \"\"");
        assert_eq!(line(&["say \"hi\""]), "\"say \\\"hi\\\"\"");
        assert_eq!(line(&["C:\\folder\\ with end\\"]), "\"C:\\folder\\ with end\\\\\"");
        assert_eq!(line(&["{\"a\":\"b c\"}"]), "\"{\\\"a\\\":\\\"b c\\\"}\"");
    }
}
