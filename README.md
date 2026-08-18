# @insentek/bluetooth-scanner

Scan nearby Bluetooth Low Energy (BLE) devices and dump **all** advertisement info — address, local name, RSSI (latest/min/max), connectable flag, service UUIDs (with well-known names), service data, manufacturer data (with company identification), and more.

No install needed — run it directly with `npx`:

```bash
npx @insentek/bluetooth-scanner
```

## Usage

```
npx @insentek/bluetooth-scanner [options]

-t, --duration <sec>   Scan duration in seconds. 0 = scan until Ctrl+C. (default: 10)
    --json             Output full results as JSON instead of a table.
-o, --output <file>    Also write the full JSON report to a file.
    --no-color         Disable ANSI colors in table output.
-h, --help             Show help.
-v, --version          Show version.
```

### Examples

```bash
# Default: 10 second scan, pretty table
npx @insentek/bluetooth-scanner

# Scan for 30 seconds, dump everything as JSON
npx @insentek/bluetooth-scanner -t 30 --json

# Scan until Ctrl+C and save a full report
npx @insentek/bluetooth-scanner -t 0 -o report.json
```

### Sample table output

```
ADDRESS            NAME                 RSSI   CONN  SEEN  SERVICES / MANUFACTURER
a1:b2:c3:d4:e5:f6  Mi Smart Band        -52    yes   41x   Heart Rate, Battery Service | Anhui Huami Information Technology Co., Ltd.
70:3c:69:xx:xx:xx  <unknown>            -68    yes   12x   - | Apple, Inc.
...
```

## What gets collected per device

| Field | Description |
| --- | --- |
| `id` / `address` | Device identifier and MAC-style address (platform dependent) |
| `addressType` | `public`, `random`, or `unknown` |
| `connectable` | Whether the device accepts connections |
| `localName` | Advertised local name |
| `rssi.latest/min/max` | Signal strength across all received advertisements |
| `advertisementCount` | How many advertisements were received |
| `txPowerLevel` | Advertised TX power, if present |
| `serviceUuids` | Advertised service UUIDs, with names for well-known services |
| `serviceData` | Service data payloads (hex) |
| `manufacturer` | Company ID (resolved to a name when known) + payload (hex) |
| `firstSeen` / `lastSeen` | Timestamps |

## Platform notes

- **macOS** — works from any terminal. macOS requires the app accessing Bluetooth to declare a usage description; if your terminal doesn't (e.g. Warp), the scanner automatically relaunches itself through a tiny helper app (`~/Library/Caches/bluetooth-scanner/Bluetooth Scanner.app`) and macOS shows a one-time "Bluetooth Scanner would like to use Bluetooth" prompt. Grant it once and future runs work everywhere. In terminals that already declare Bluetooth usage (Terminal.app, iTerm2, VS Code) the scan runs directly.
- **Linux** — may require `sudo`, or grant capabilities once:
  `sudo setcap cap_net_raw+eip $(eval readlink -f $(which node))`
- **Windows** — requires a BLE-capable adapter with standard Windows drivers.

Requires Node.js >= 18.

## Development

```bash
git clone https://github.com/insentek/bluetooth-scanner.git
cd bluetooth-scanner
npm install
node bin/bluetooth-scanner.js
```

## Publishing

Releases are published to npm automatically by GitHub Actions when a GitHub release is created (see `.github/workflows/publish.yml`). The workflow uses the organization-level `NPM_TOKEN` secret.

## License

MIT — see [LICENSE](LICENSE).
