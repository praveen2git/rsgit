use std::env;
use std::path::PathBuf;
use std::process::Command;

fn main() {
    println!("cargo:rerun-if-changed=assets/rsgit.rc");
    println!("cargo:rerun-if-changed=assets/rsgit.ico");

    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR"));
        let res_path = out_dir.join("rsgit_res.o");
        let windres = if cfg!(windows) {
            "windres"
        } else {
            "x86_64-w64-mingw32-windres"
        };
        let status = Command::new(windres)
            .args(["assets/rsgit.rc", "-O", "coff", "-o"])
            .arg(&res_path)
            .status()
            .expect("Failed to run windres for Windows icon resource");
        assert!(status.success(), "windres failed");
        println!("cargo:rustc-link-arg-bin=rsgit={}", res_path.display());
    }
}
