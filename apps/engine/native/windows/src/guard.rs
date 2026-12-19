//! The data guard of Vecdo on Windows: Microsoft Execution Containers (MXC), on Windows 11 24H2 and later with the update
//! of October 2026, as the owner chose on 2026-12-10. A program in it reads every local drive, writes only the folders the
//! engine names, and reaches the servers of this computer. It reaches the network only through the proxy of the engine,
//! whose address the engine gives it in the variables of the policy (net.rs), so that Vecdo keeps a list of the hosts of
//! each task. What it starts stays in it, and all of it ends with this helper.

use std::collections::BTreeMap;
use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};

use mxc_sdk::v1::{
    self, ContainerRequest, Containment, FilesystemPolicy, NetworkAction, NetworkEgressPolicy, NetworkIngressPolicy,
    NetworkPolicy, SpawnExtendedOptions, SpawnStdio, UiPolicy, WaitResult, configs::ProcessContainerConfig,
};
use serde::Deserialize;
use windows_sys::Win32::Storage::FileSystem::{GetDriveTypeW, GetLogicalDrives};
use windows_sys::Win32::System::WindowsProgramming::DRIVE_FIXED;

// The SDK of MXC sends usage events to Microsoft unless MXC_TELEMETRY_COMPONENT_PATH is empty while it is built, as
// .cargo/config.toml of this folder makes it. Cargo reads that file only when it is started in this folder, so a build
// started anywhere else stops here instead of sending anything.
const _: () = assert!(
    matches!(option_env!("MXC_TELEMETRY_COMPONENT_PATH"), Some(path) if path.is_empty()),
    "Build vecdo-windows in apps/engine/native/windows, where .cargo/config.toml keeps the telemetry of MXC off"
);

/// What the engine allows a program, written to a file for `run --guard`.
#[derive(Deserialize)]
pub struct Policy {
    /// Folders and files that may be changed, created and deleted.
    pub writable: Vec<String>,
    /// Places inside them that may only be read, like the settings and hooks of git.
    pub closed: Vec<String>,
    /// Files and folders that may not even be read, like the key of the engine and the folders of the other accounts.
    /// A writable folder inside one of them stays open, as the more specific path wins in MXC.
    #[serde(default)]
    pub unreadable: Vec<String>,
    /// Variables that the program gets instead of those of this helper with the same name, whatever its letters, like
    /// HTTPS_PROXY with the address of the proxy of the engine. One that is empty it does not get at all.
    #[serde(default)]
    pub environment: BTreeMap<String, String>,
    /// Folders that come first on PATH, like the one with the ssh of the guard (net.rs).
    #[serde(default)]
    pub path: Vec<String>,
}

/// The roots of the drives of this computer that are not removable or of the network, which the program may read.
fn local_drives() -> Vec<String> {
    let mask = unsafe { GetLogicalDrives() };
    (0..26u8)
        .filter(|n| mask & (1 << n) != 0)
        .map(|n| format!("{}:\\", (b'A' + n) as char))
        .filter(|root| {
            let wide: Vec<u16> = root.encode_utf16().chain(std::iter::once(0)).collect();
            unsafe { GetDriveTypeW(wide.as_ptr()) == DRIVE_FIXED }
        })
        .collect()
}

/// A container for `command`, with the environment of this helper, which the engine chose.
fn request(command: String, policy: &Policy) -> ContainerRequest {
    let mut container = ProcessContainerConfig::default();
    container.capabilities = vec!["registryRead".into()];
    let mut readonly = local_drives();
    readonly.extend(policy.closed.iter().cloned());
    let mut request = ContainerRequest::new(command);
    request.filesystem = Some(FilesystemPolicy {
        readwrite_paths: policy.writable.clone(),
        readonly_paths: readonly,
        denied_paths: policy.unreadable.clone(),
        ..Default::default()
    });
    // No network of its own: what it reaches, it reaches through the proxy of the engine on this computer.
    request.network = Some(NetworkPolicy {
        egress: Some(NetworkEgressPolicy { default: Some(NetworkAction::Deny), ..Default::default() }),
        // The proxy and the hub of Vecdo, and the servers of the project on this computer, which ask for their token anyway.
        ingress: Some(NetworkIngressPolicy {
            default: Some(NetworkAction::Deny),
            host_loopback: Some(NetworkAction::Allow),
        }),
        ..Default::default()
    });
    // Without the user interface node, PowerShell and git do not even start.
    request.ui = Some(UiPolicy { disable: false, ..Default::default() });
    request.containment = Containment::ProcessContainer(container);
    request.working_directory = std::env::current_dir().ok().map(|dir| dir.to_string_lossy().into_owned());
    let apps = std::env::var_os("LOCALAPPDATA").map(|local| PathBuf::from(local).join("Microsoft").join("WindowsApps"));
    request.environment = Some(environment(std::env::vars_os(), policy, apps.as_deref()));
    request.inherit_default_environment = Some(false);
    request
}

/// The variables of a program in the guard: those of this helper, of which the policy's own take the place of those with
/// the same name, whatever their letters, as Windows knows no difference there. Its PATH starts with the folders of the
/// policy and has no aliases of the Store.
pub fn environment(
    inherited: impl Iterator<Item = (OsString, OsString)>,
    policy: &Policy,
    apps: Option<&Path>,
) -> Vec<(String, String)> {
    let own = &policy.environment;
    let replaced = |key: &OsStr| own.keys().any(|name| key.eq_ignore_ascii_case(name));
    let kept = inherited.filter(|(key, _)| !replaced(key)).map(|(key, value)| (lossy(key), lossy(value)));
    let given = own.iter().filter(|(_, value)| !value.is_empty()).map(|(key, value)| (key.clone(), value.clone()));
    let mut found: Vec<(String, String)> = kept.chain(given).collect();
    if !found.iter().any(|(key, _)| key.eq_ignore_ascii_case("PATH")) {
        found.push(("Path".to_owned(), String::new()));
    }
    for (_, value) in found.iter_mut().filter(|(key, _)| key.eq_ignore_ascii_case("PATH")) {
        let first = policy.path.iter().map(PathBuf::from);
        let all = first.chain(std::env::split_paths(OsStr::new(value.as_str())).filter(|folder| !folder.as_os_str().is_empty()));
        let joined = std::env::join_paths(all).unwrap_or_else(|_| OsString::from(value.as_str()));
        *value = lossy(without_store_aliases(&joined, apps));
    }
    found
}

fn lossy(text: OsString) -> String {
    text.to_string_lossy().into_owned()
}

/// The PATH of a program in the guard without the folders of the App Execution Aliases of the Microsoft Store: the
/// WindowsApps folder of the user, and any folder whose pwsh.exe is such an alias. Nothing in them starts in a container,
/// where Windows fails with error 1920, so that an agent that looks for PowerShell on its PATH, like Codex, finds a real
/// one, or Windows PowerShell. `apps`: the WindowsApps folder of the user.
pub fn without_store_aliases(path: &OsStr, apps: Option<&Path>) -> OsString {
    let kept: Vec<PathBuf> = std::env::split_paths(path)
        .filter(|folder| !(apps.is_some_and(|apps| same_folder(folder, apps)) || has_store_shell(folder)))
        .collect();
    std::env::join_paths(kept).unwrap_or_else(|_| path.to_owned())
}

fn same_folder(a: &Path, b: &Path) -> bool {
    let plain = |path: &Path| path.to_string_lossy().trim_end_matches(['\\', '/']).to_lowercase();
    plain(a) == plain(b)
}

fn has_store_shell(folder: &Path) -> bool {
    matches!(crate::reparse::tag(&folder.join("pwsh.exe")), Ok(Some(tag)) if tag == crate::reparse::APPEXECLINK)
}

/// Runs `command` in the guard with the pipes of the engine, and gives its exit code.
pub fn run(command: String, policy: &Policy) -> Result<u32, String> {
    let mut options = SpawnExtendedOptions::default();
    options.stdio = SpawnStdio::Inherit;
    let mut child = v1::spawn_with_extended_options(request(command, policy), options).map_err(|error| error.to_string())?;
    match child.wait_detailed().map_err(|error| error.to_string())? {
        WaitResult::Exited(code) => Ok(code as u32),
        _ => Ok(124),
    }
}

/// Whether this Windows has the guard: what MXC says about itself, and a program that really starts in it, because a
/// computer can say yes and still fail to start one.
pub fn check() -> Result<(), String> {
    let facts = v1::probe(None).map_err(|error| error.to_string())?;
    if let Some(error) = facts.error {
        return Err(error);
    }
    if !facts.probes.base_container_api_present {
        return Err("This Windows has no Microsoft Execution Containers".into());
    }
    // Without it a container could read the key of the engine: then this Windows has no guard.
    if !facts.probes.base_container_supports_deny_paths {
        return Err("The containers of this Windows cannot keep a file from being read".into());
    }
    let system = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
    let denied = std::env::temp_dir().join("vecdo-guard-check-denied");
    let policy = Policy {
        writable: Vec::new(),
        closed: Vec::new(),
        unreadable: vec![denied.to_string_lossy().into_owned()],
        environment: BTreeMap::new(),
        path: Vec::new(),
    };
    if let code @ 1.. = run(format!("\"{system}\\System32\\cmd.exe\" /d /c exit 0"), &policy)? {
        return Err(format!("A program in the container ended with {code}"));
    }
    // Nor may it reach the network in another way, like through the transfer service of Windows: else this Windows has
    // no guard.
    let helper = std::env::current_exe().map_err(|error| error.to_string())?;
    match run(format!("\"{}\" network-check", helper.display()), &policy)? {
        0 => Ok(()),
        _ => Err("A program in the container reaches the network without Vecdo, through the transfer service of Windows".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_path_in_the_guard_leaves_out_the_aliases_of_the_store() {
        let apps = Path::new("C:\\Users\\friend\\AppData\\Local\\Microsoft\\WindowsApps");
        let path = OsStr::new(
            "C:\\Windows\\System32;c:\\users\\Friend\\AppData\\Local\\Microsoft\\WindowsApps\\;C:\\Program Files\\Git\\cmd",
        );
        assert_eq!(
            without_store_aliases(path, Some(apps)),
            OsString::from("C:\\Windows\\System32;C:\\Program Files\\Git\\cmd")
        );
        // Without a folder of the user's own, nothing else goes.
        assert_eq!(without_store_aliases(OsStr::new("C:\\a;C:\\b"), None), OsString::from("C:\\a;C:\\b"));
    }

    #[test]
    fn the_variables_of_the_policy_take_the_place_of_those_with_the_same_name() {
        let inherited = [
            ("https_proxy", "http://corp:8080"),
            ("Path", "C:\\a"),
            ("HOME", "C:\\Users\\friend"),
            ("GIT_SSH_COMMAND", "ssh -i key"),
        ]
            .map(|(key, value)| (OsString::from(key), OsString::from(value)));
        let policy = Policy {
            writable: Vec::new(),
            closed: Vec::new(),
            unreadable: Vec::new(),
            environment: BTreeMap::from([
                ("HTTPS_PROXY".to_owned(), "http://127.0.0.1:5000".to_owned()),
                ("git_ssh_command".to_owned(), String::new()),
            ]),
            path: vec!["C:\\vecdo\\bin".to_owned()],
        };
        let mut found = environment(inherited.into_iter(), &policy, None);
        found.sort();
        assert_eq!(
            found,
            [("HOME", "C:\\Users\\friend"), ("HTTPS_PROXY", "http://127.0.0.1:5000"), ("Path", "C:\\vecdo\\bin;C:\\a")]
                .map(|(key, value)| (key.to_owned(), value.to_owned()))
        );
    }
}
