# RSGit

Fast, lightweight, MIT-licensed desktop Git GUI workbench built with Rust (`gix`, `axum`, `imara-diff`, `rusqlite`), Preact (`@preact/signals`), and native WebView (`tao` + `wry` WebView2 / WebKitGTK).

## Features

- **Standard, Working Tree & Log / Graph windows** with dockable split/tab panes
- **Curved commit graph rails**, ref filtering, compact linear history, and inline `+`/`-` diff stats
- **Hunk & line staging**, Index Editor, commit message length guides, and amend/sign-off
- **Inline & modal Image Compare** (`Side-by-Side`, `Wipe`, `Alpha Blend`)
- **3-way Conflict Solver**, Blame, Stashes, Reflog Recovery, Worktrees & Submodules
- **Hosting integrations** for GitHub, GitLab, Bitbucket, and AWS CodeCommit (pure-Rust SigV4)
- **Encrypted local Credential Vault** with optional Master Password
- **Cross-platform external tool launchers** (Explorer, Terminal, PowerShell, Git-Shell, VSCode)
- **Portable mode** (place an empty `rsgit.portable` file next to the binary to store data under `./data/`)

## Build from Source

Requires Node.js 20+ and Rust (stable).

1. **Build the UI** (must run first so `include_dir` embeds `ui/dist`):
   ```bash
   cd ui
   npm install
   npm run build
   ```
2. **Run Rust daemon tests:**
   ```bash
   cd ../daemon
   cargo test
   ```
3. **Build or run the desktop app (`rsgit`):**
   ```bash
   cd ../desktop
   cargo run --release
   ```

## E2E Tests

```bash
cd e2e
npm install
npx playwright test
```

## License

MIT - see [LICENSE](./LICENSE).
