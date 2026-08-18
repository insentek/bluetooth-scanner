#!/usr/bin/env node
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { DeviceRecord } from '../lib/device.js';
import { renderJson, renderTable } from '../lib/render.js';

const require = createRequire(import.meta.url);
const { version } = require('../package.json');

// Internal flag used when relaunched through the macOS permission helper:
// redirect all console output into a report file the parent streams back to
// the user's terminal (LaunchServices gives the helper no tty of its own).
const reportIdx = process.argv.indexOf('--bt-report');
if (reportIdx !== -1 && process.argv[reportIdx + 1]) {
  const reportPath = process.argv[reportIdx + 1];
  process.argv.splice(reportIdx, 2);
  const { attachReportFile } = await import('../lib/macos-permission.js');
  attachReportFile(reportPath);
}

const HELP = `
bluetooth-scanner v${version}
Scan nearby Bluetooth Low Energy (BLE) devices and show all advertisement info.

USAGE
  npx @insentek/bluetooth-scanner [options]

OPTIONS
  -t, --duration <sec>   Scan duration in seconds. 0 = scan until Ctrl+C. (default: 10)
      --json             Output full results as JSON instead of a table.
  -o, --output <file>    Also write the full JSON report to a file.
      --no-color         Disable ANSI colors in table output.
  -h, --help             Show this help.
  -v, --version          Show version.

NOTES
  macOS   Works from any terminal. If your terminal lacks Bluetooth
          permission, the scanner relaunches through a small helper app
          and macOS will prompt you to allow Bluetooth access.
  Linux   May require sudo, or grant capabilities once:
          sudo setcap cap_net_raw+eip $(eval readlink -f $(which node))
  Windows Requires a BLE-capable adapter with standard drivers.
`;

function parseArgs(argv) {
  const options = {
    duration: 10,
    json: false,
    output: null,
    color: process.stdout.isTTY,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case '-h':
      case '--help':
        console.log(HELP);
        process.exit(0);
      case '-v':
      case '--version':
        console.log(version);
        process.exit(0);
      case '--json':
        options.json = true;
        break;
      case '--no-color':
        options.color = false;
        break;
      case '-t':
      case '--duration': {
        const value = Number(argv[++i]);
        if (!Number.isFinite(value) || value < 0) {
          fail(`Invalid duration: "${argv[i]}" — expected a number of seconds >= 0.`);
        }
        options.duration = value;
        break;
      }
      case '-o':
      case '--output': {
        const file = argv[++i];
        if (!file) fail(`Missing file path after ${arg}.`);
        options.output = file;
        break;
      }
      default:
        if (arg.startsWith('--duration=')) {
          const value = Number(arg.slice('--duration='.length));
          if (!Number.isFinite(value) || value < 0) {
            fail(`Invalid duration: "${arg}" — expected a number of seconds >= 0.`);
          }
          options.duration = value;
        } else if (arg.startsWith('--output=')) {
          options.output = arg.slice('--output='.length);
        } else {
          fail(`Unknown option: "${arg}". Run with --help to see usage.`);
        }
    }
  }
  return options;
}

function fail(message) {
  console.error(`bluetooth-scanner: ${message}`);
  process.exit(1);
}

async function waitForPoweredOn(noble, timeoutMs = 30000) {
  if (noble.state === 'poweredOn') return;

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(
        new Error(
          `Bluetooth adapter state is "${noble.state}" after ${timeoutMs / 1000}s. ` +
            'Make sure Bluetooth is turned on and, if macOS is showing a ' +
            'Bluetooth permission prompt, click "Allow".',
        ),
      );
    }, timeoutMs);

    const onStateChange = (state) => {
      if (state === 'poweredOn') {
        cleanup();
        resolve();
      } else if (state === 'unsupported' || state === 'unauthorized') {
        cleanup();
        reject(
          new Error(
            state === 'unsupported'
              ? 'This device does not support Bluetooth Low Energy (or no adapter was found).'
              : 'Bluetooth access is unauthorized. Grant Bluetooth permission to your terminal app and retry.',
          ),
        );
      }
    };

    const cleanup = () => {
      clearTimeout(timer);
      noble.removeListener('stateChange', onStateChange);
    };

    noble.on('stateChange', onStateChange);
  });
}

async function main() {
  const options = parseArgs(process.argv.slice(2));

  // On macOS, make sure this process tree is allowed to touch CoreBluetooth
  // before loading noble — TCC kills the process outright otherwise. This
  // may re-exec the CLI through a helper app (see lib/macos-permission.js).
  if (process.platform === 'darwin') {
    const { ensureMacosBluetoothAccess } = await import(
      '../lib/macos-permission.js'
    );
    await ensureMacosBluetoothAccess();
  }

  const { default: noble } = await import('@stoprocent/noble');

  if (!options.json) {
    console.error(
      options.duration === 0
        ? 'Scanning for BLE devices… press Ctrl+C to stop.'
        : `Scanning for BLE devices for ${options.duration}s…`,
    );
  }

  await waitForPoweredOn(noble);

  const devices = new Map();
  const onDiscover = (peripheral) => {
    const key = peripheral.id ?? peripheral.address;
    const existing = devices.get(key);
    if (existing) {
      existing.update(peripheral);
    } else {
      devices.set(key, new DeviceRecord(peripheral));
    }
  };
  noble.on('discover', onDiscover);

  await noble.startScanningAsync([], true);

  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    noble.removeListener('discover', onDiscover);
    try {
      await noble.stopScanningAsync();
    } catch {
      // Adapter may already be gone; results are still valid.
    }

    const output = options.json
      ? renderJson(devices)
      : renderTable(devices, { useColor: options.color });
    console.log(output);

    if (options.output) {
      try {
        await writeFile(options.output, renderJson(devices), 'utf8');
        console.error(`Full JSON report written to ${options.output}`);
      } catch (error) {
        fail(`Could not write report to ${options.output}: ${error.message}`);
      }
    }

    process.exit(0);
  };

  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  if (options.duration > 0) {
    setTimeout(stop, options.duration * 1000);
  }
}

main().catch((error) => {
  fail(error.message);
});
