// A fake agent as the .exe that Vecdo looks for on Windows, like claude.exe: it runs fake.mjs beside it with its own name
// and its words, in the Node.js of the journey, with the same input and output. run.mjs compiles it for each run.
use std::{env, path::Path, process::Command};

fn main() {
    let own = env::current_exe().expect("its own path");
    let name = own.file_stem().expect("its own name").to_owned();
    let home = Path::new(env!("JOURNEY"));
    let ended = Command::new(home.join("bin").join("node.exe"))
        .arg(home.join("fakes").join("fake.mjs"))
        .arg(name)
        .args(env::args_os().skip(1))
        .status()
        .expect("the Node.js of the journey");
    std::process::exit(ended.code().unwrap_or(1));
}
