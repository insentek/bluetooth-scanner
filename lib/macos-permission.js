/**
 * macOS Bluetooth permission helper.
 *
 * macOS TCC kills (SIGABRT) any process that touches CoreBluetooth when the
 * responsible process for the process tree does not declare
 * NSBluetoothAlwaysUsageDescription in its Info.plist. Terminal.app, iTerm2
 * and VS Code declare it; several other terminals (e.g. Warp) do not, which
 * makes noble crash instantly.
 *
 * Strategy:
 *   1. Run a tiny probe child process that initializes CoreBluetooth.
 *   2. If the probe survives, BLE access is safe — continue normally.
 *   3. If the probe is aborted, generate a minimal helper .app bundle (which
 *      carries the usage-description key) in ~/Library/Caches and re-exec the
 *      CLI through it. macOS then attributes the Bluetooth request to the
 *      helper app and shows the user a proper permission prompt.
 */
import { execFile, execFileSync, spawn } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const probeScript = join(here, 'macos-probe.js');
const cliScript = join(here, '..', 'bin', 'bluetooth-scanner.js');

const BUNDLE_ID = 'com.insentek.bluetooth-scanner';
const APP_NAME = 'Bluetooth Scanner';
const USAGE_DESCRIPTION =
  'bluetooth-scanner needs Bluetooth access to discover nearby BLE devices.';

const LAUNCHED_ENV = 'BT_SCANNER_LAUNCHED';
const REPORT_FLAG = '--bt-report';

function runProbe() {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [probeScript],
      { timeout: 20000 },
      (error) => {
        // Survived CoreBluetooth initialization → BLE access is safe.
        if (!error) return resolve('ok');
        // SIGABRT from TCC (or any other probe failure) → use the wrapper.
        return resolve('aborted');
      },
    );
  });
}

function wrapperAppDir() {
  return join(
    homedir(),
    'Library',
    'Caches',
    'bluetooth-scanner',
    `${APP_NAME}.app`,
  );
}

function plistContent() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>CFBundleIdentifier</key>
\t<string>${BUNDLE_ID}</string>
\t<key>CFBundleName</key>
\t<string>bluetooth-scanner</string>
\t<key>CFBundleDisplayName</key>
\t<string>${APP_NAME}</string>
\t<key>CFBundleExecutable</key>
\t<string>node-bt</string>
\t<key>CFBundlePackageType</key>
\t<string>APPL</string>
\t<key>CFBundleVersion</key>
\t<string>1</string>
\t<key>NSBluetoothAlwaysUsageDescription</key>
\t<string>${USAGE_DESCRIPTION}</string>
</dict>
</plist>
`;
}

/**
 * Place the current node binary inside the bundle and ad-hoc re-sign the
 * bundle. TCC attributes a process to the .app bundle containing its main
 * executable AND matching code signature — so the bundled binary must BE the
 * runtime (a shell-script launcher would re-exec node from its original path
 * and lose attribution), and it must be re-signed (the original Node.js
 * signature would make TCC treat it as plain "node" again). The binary is
 * copied, never hard-linked, because re-signing rewrites it.
 */
function placeNodeBinary(targetPath) {
  if (existsSync(targetPath)) rmSync(targetPath);
  copyFileSync(process.execPath, targetPath);
  chmodSync(targetPath, 0o755);
}

function signBundle(appDir) {
  execFileSync(
    'codesign',
    ['--force', '--sign', '-', '--identifier', BUNDLE_ID, appDir],
    { stdio: 'pipe' },
  );
}

function sameFile(a, b) {
  try {
    const sa = statSync(a);
    const sb = statSync(b);
    return sa.ino === sb.ino && sa.dev === sb.dev && sa.size === sb.size;
  } catch {
    return false;
  }
}

function isBundleSigned(appDir) {
  try {
    execFileSync('codesign', ['--verify', '--verbose=0', appDir], {
      stdio: 'pipe',
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Create (or refresh) the helper .app and return the bundled node binary
 * path. The binary tracks the current process.execPath, so the app is
 * regenerated when the node runtime changes (e.g. nvm version switch).
 */
function ensureWrapperApp() {
  const appDir = wrapperAppDir();
  const macosDir = join(appDir, 'Contents', 'MacOS');
  const nodePath = join(macosDir, 'node-bt');
  const plistPath = join(appDir, 'Contents', 'Info.plist');

  mkdirSync(macosDir, { recursive: true });
  writeFileSync(plistPath, plistContent());
  if (!existsSync(nodePath) || !sameFile(nodePath, process.execPath)) {
    placeNodeBinary(nodePath);
  }
  if (!isBundleSigned(appDir)) {
    signBundle(appDir);
  }
  return nodePath;
}

/**
 * Stream bytes appended to `path` into `target`, starting at `offset`.
 * Returns the new offset.
 */
function drain(path, offset, target) {
  let size = 0;
  try {
    size = statSync(path).size;
  } catch {
    return offset;
  }
  if (size <= offset) return offset;
  const fd = openSync(path, 'r');
  try {
    const length = size - offset;
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, offset);
    target.write(buffer);
  } finally {
    closeSync(fd);
  }
  return size;
}

/**
 * Re-run the CLI through the helper app via LaunchServices (`open -W`).
 *
 * Only a LaunchServices-launched bundled app becomes its own TCC-responsible
 * process; plainly spawned children inherit the terminal's (lacking)
 * identity. `open` does not forward stdio or exit codes, so the child writes
 * all console output to a report file (see --bt-report handling in the CLI)
 * and its exit code to a sidecar file; we stream the report file live.
 */
async function relaunchThroughHelper() {
  const appDir = wrapperAppDir();
  ensureWrapperApp();

  const reportPath = join(tmpdir(), `bluetooth-scanner-${process.pid}.log`);
  const exitPath = `${reportPath}.exit`;

  console.error(
    'This terminal does not have Bluetooth permission.\n' +
      `Relaunching through the "${APP_NAME}" helper — ` +
      'please click "Allow" when macOS asks for Bluetooth access.',
  );

  const child = spawn(
    'open',
    [
      '-W',
      appDir,
      '--args',
      cliScript,
      REPORT_FLAG,
      reportPath,
      ...process.argv.slice(2),
    ],
    { stdio: 'inherit' },
  );

  let offset = 0;
  const stream = setInterval(() => {
    offset = drain(reportPath, offset, process.stdout);
  }, 250);

  const onSigint = () => {
    // The helper runs in another session and won't receive our Ctrl+C.
    try {
      execFileSync('pkill', ['-f', `${REPORT_FLAG} ${reportPath}`], {
        stdio: 'pipe',
      });
    } catch {
      // Already gone.
    }
  };
  process.on('SIGINT', onSigint);

  await new Promise((resolve) => {
    child.on('error', resolve);
    child.on('exit', resolve);
  });

  clearInterval(stream);
  process.removeListener('SIGINT', onSigint);

  // Give the helper a moment to flush its exit sidecar, then drain the rest.
  await new Promise((r) => setTimeout(r, 300));
  offset = drain(reportPath, offset, process.stdout);

  let code = 1;
  try {
    code = Number(String(readFileSyncText(exitPath)).trim());
    if (!Number.isInteger(code)) code = 1;
  } catch {
    // Helper never reported — `open` failed or the app died instantly.
  }

  rmSync(reportPath, { force: true });
  rmSync(exitPath, { force: true });
  process.exit(code);
}

function readFileSyncText(path) {
  const fd = openSync(path, 'r');
  try {
    const { size } = statSync(path);
    const buffer = Buffer.alloc(size);
    readSync(fd, buffer, 0, size, 0);
    return buffer.toString('utf8');
  } finally {
    closeSync(fd);
  }
}

/**
 * Redirect this process's console output into a report file, synchronously
 * (appendFileSync) so nothing is lost when the process exits, and record the
 * exit code in a sidecar file. Invoked from the CLI when REPORT_FLAG is set.
 *
 * @param {string} reportPath
 */
export function attachReportFile(reportPath) {
  // Synchronous appends so no output is lost when the process exits.
  const sink = new Writable({
    write(chunk, _encoding, callback) {
      try {
        appendFileSync(reportPath, chunk);
      } catch {
        // Nowhere useful to report this; keep the process alive.
      }
      callback();
    },
  });
  globalThis.console = new console.Console({ stdout: sink, stderr: sink });
  process.on('exit', (code) => {
    try {
      writeFileSync(`${reportPath}.exit`, String(code));
    } catch {
      // Nothing sensible to do at this point.
    }
  });
}

/**
 * Ensure it is safe to initialize CoreBluetooth in this process. If not,
 * re-run the CLI through the helper app (this never returns in that case).
 */
export async function ensureMacosBluetoothAccess() {
  if (process.platform !== 'darwin') return;
  // Already running inside the helper app (bundled node binary path).
  if (process.execPath.startsWith(wrapperAppDir())) return;
  if (process.env[LAUNCHED_ENV] === '1') return;

  const status = await runProbe();
  if (status === 'ok') return;

  try {
    await relaunchThroughHelper();
  } catch {
    // Helper path failed — fall through and let noble's own error handling
    // explain the situation.
  }
}
