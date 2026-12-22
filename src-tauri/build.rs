// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
fn main() {
    println!("cargo:rerun-if-changed=commands.txt");
    println!("cargo:rerun-if-changed=capabilities");
    println!("cargo:rerun-if-changed=capabilities-e2e");
    let e2e = std::env::var_os("CARGO_FEATURE_E2E").is_some();
    let listing: &'static str = Box::leak(std::fs::read_to_string("commands.txt").expect("commands.txt").into_boxed_str());
    let names: Vec<&'static str> = listing
        .lines()
        .filter_map(|line| line.split_once(' '))
        .filter(|(_, access)| e2e || *access != "e2e")
        .map(|(name, _)| name)
        .collect();
    let names: &'static [&'static str] = Box::leak(names.into_boxed_slice());
    let pattern = if e2e { "capabilities*/*.json" } else { "capabilities/*.json" };
    let attributes = tauri_build::Attributes::new()
        .capabilities_path_pattern(pattern)
        .app_manifest(tauri_build::AppManifest::new().commands(names));
    tauri_build::try_build(attributes).expect("tauri-build");
}
