import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const binDir = resolve(process.cwd(), 'node_modules', '.bin');
mkdirSync(binDir, { recursive: true });

const unixShim = `#!/usr/bin/env sh
node "$(dirname "$0")/../../dist/cli/bin.js" "$@"
`;
const windowsCmdShim = `@ECHO OFF\r\nnode "%~dp0\\..\\..\\dist\\cli\\bin.js" %*\r\n`;
const windowsPsShim = `#!/usr/bin/env pwsh\r\nnode "$PSScriptRoot\\..\\..\\dist\\cli\\bin.js" @args\r\n`;

const unixPath = resolve(binDir, 'tvl-core');
writeFileSync(unixPath, unixShim, 'utf8');
chmodSync(unixPath, 0o755);
writeFileSync(resolve(binDir, 'tvl-core.cmd'), windowsCmdShim, 'utf8');
writeFileSync(resolve(binDir, 'tvl-core.ps1'), windowsPsShim, 'utf8');
