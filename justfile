set dotenv-load := true

[windows]
set shell := ["pwsh.exe", "-NoLogo", "-ExecutionPolicy", "RemoteSigned", "-Command"]

import 'justfiles/build.just'
import 'justfiles/dev.just'
import 'justfiles/quality.just'

# Install the workspace toolchain and dependencies.
setup:
    mise install
    pnpm install
    cargo check --workspace --all-features

# Run the developer CLI. Use --help to explore commands.
[positional-arguments]
[script('node')]
dev-cli *args:
    const { spawnSync } = require("node:child_process");
    const child = spawnSync(process.execPath, ["scripts/dev-cli.ts", ...process.argv.slice(2)], { stdio: "inherit" });
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
