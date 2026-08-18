const ANSI = {
  reset: '[0m',
  bold: '[1m',
  dim: '[2m',
  green: '[32m',
  yellow: '[33m',
  red: '[31m',
  cyan: '[36m',
};

function paint(text, code, useColor) {
  return useColor ? `${code}${text}${ANSI.reset}` : text;
}

function pad(value, width) {
  const str = String(value);
  // Pad based on visible length (no ANSI codes are passed here).
  return str.length >= width ? str : str + ' '.repeat(width - str.length);
}

function truncate(value, max) {
  const str = String(value);
  return str.length > max ? str.slice(0, max - 1) + '…' : str;
}

function rssiColor(rssi, useColor) {
  // 127 (or any non-negative value) is the BLE "RSSI not available" sentinel.
  if (typeof rssi !== 'number' || rssi >= 0) {
    return paint('?', ANSI.dim, useColor);
  }
  if (rssi >= -60) return paint(`${rssi}`, ANSI.green, useColor);
  if (rssi >= -75) return paint(`${rssi}`, ANSI.yellow, useColor);
  return paint(`${rssi}`, ANSI.red, useColor);
}

/**
 * Render the collected device records as a human-readable table.
 *
 * @param {Map<string, import('./device.js').DeviceRecord>} devices
 * @param {{ useColor?: boolean }} options
 */
export function renderTable(devices, { useColor = true } = {}) {
  const records = [...devices.values()]
    .map((record) => record.toJSON())
    .sort((a, b) => b.rssi.latest - a.rssi.latest);

  if (records.length === 0) {
    return 'No Bluetooth devices discovered.';
  }

  const rows = records.map((device) => ({
    address: device.address || device.id,
    name: device.localName ?? paint('<unknown>', ANSI.dim, useColor),
    rssi: device.rssi.latest,
    connectable:
      device.connectable === null ? '?' : device.connectable ? 'yes' : 'no',
    services:
      device.serviceUuids
        .map((s) => s.name ?? s.uuid)
        .join(', ') || '-',
    manufacturer: device.manufacturer
      ? `${device.manufacturer.companyName ?? device.manufacturer.companyId ?? ''}`
      : '-',
    seen: `${device.advertisementCount}x`,
  }));

  const widths = {
    address: Math.max(7, ...rows.map((r) => String(r.address).length)),
    name: Math.min(
      28,
      Math.max(4, ...rows.map((r) => String(r.name).length)),
    ),
  };

  const header =
    paint(
      `${pad('ADDRESS', widths.address)}  ${pad('NAME', widths.name)}  RSSI   CONN  SEEN  SERVICES / MANUFACTURER`,
      ANSI.bold + ANSI.cyan,
      useColor,
    );

  const lines = rows.map((row) => {
    const left =
      `${pad(row.address, widths.address)}  ` +
      `${pad(truncate(row.name, widths.name), widths.name)}  ` +
      `${pad(rssiColor(row.rssi, useColor), 5)}  ` +
      `${pad(row.connectable, 4)}  ` +
      `${pad(row.seen, 4)}  `;
    const detail = [row.services, row.manufacturer]
      .filter((part) => part && part !== '-')
      .join('  |  ') || '-';
    return left + detail;
  });

  const summary =
    `\n${records.length} device(s) found. ` +
    paint('RSSI: green ≥ -60 (near), yellow ≥ -75, red < -75 (far)', ANSI.dim, useColor);

  return [header, ...lines, summary].join('\n');
}

/**
 * Render the collected device records as pretty-printed JSON.
 *
 * @param {Map<string, import('./device.js').DeviceRecord>} devices
 */
export function renderJson(devices) {
  const records = [...devices.values()]
    .map((record) => record.toJSON())
    .sort((a, b) => b.rssi.latest - a.rssi.latest);
  return JSON.stringify(
    {
      scannedAt: new Date().toISOString(),
      deviceCount: records.length,
      devices: records,
    },
    null,
    2,
  );
}
