/**
 * Well-known Bluetooth SIG company identifiers (subset).
 * Full list: https://www.bluetooth.com/specifications/assigned-numbers/company-identifiers/
 */
const COMPANY_IDS = new Map([
  [0x0000, 'Ericsson Technology Licensing'],
  [0x0001, 'Nokia Mobile Phones'],
  [0x0002, 'Intel Corp.'],
  [0x0003, 'IBM Corp.'],
  [0x0004, 'Toshiba Corp.'],
  [0x0005, '3Com'],
  [0x0006, 'Microsoft'],
  [0x0007, 'Lucent'],
  [0x0008, 'Motorola'],
  [0x0009, 'Infineon Technologies AG'],
  [0x000a, 'Qualcomm Technologies International, Ltd. (QTIL)'],
  [0x000f, 'Broadcom Corporation'],
  [0x001d, 'Qualcomm Incorporated'],
  [0x004c, 'Apple, Inc.'],
  [0x0057, 'Realtek Semiconductor Corporation'],
  [0x0059, 'Nordic Semiconductor ASA'],
  [0x005f, 'Wicentric, Inc.'],
  [0x0060, 'GN Netcom A/S'],
  [0x0075, 'Samsung Electronics Co. Ltd.'],
  [0x0087, 'Garmin International, Inc.'],
  [0x00d2, 'Beats Electronics'],
  [0x00df, 'Sony Corporation'],
  [0x00e0, 'Google'],
  [0x0131, 'Cypress Semiconductor Corporation'],
  [0x0136, 'Logitech International SA'],
  [0x0157, 'Anhui Huami Information Technology Co., Ltd.'],
  [0x0171, 'Amazon Fulfillment Services, Inc.'],
  [0x01da, 'Bose Corporation'],
  [0x02e5, 'Espressif Incorporated'],
  [0x0499, 'Xiaomi Inc.'],
  [0x0550, 'Huawei Technologies Co., Ltd.'],
]);

/**
 * Well-known 16-bit service UUIDs (subset).
 */
const SERVICE_NAMES = new Map([
  ['1800', 'Generic Access'],
  ['1801', 'Generic Attribute'],
  ['1802', 'Immediate Alert'],
  ['1803', 'Link Loss'],
  ['1804', 'Tx Power'],
  ['1805', 'Current Time Service'],
  ['1808', 'Glucose'],
  ['1809', 'Health Thermometer'],
  ['180a', 'Device Information'],
  ['180d', 'Heart Rate'],
  ['180e', 'Phone Alert Status Service'],
  ['180f', 'Battery Service'],
  ['1810', 'Blood Pressure'],
  ['1811', 'Alert Notification Service'],
  ['1812', 'Human Interface Device'],
  ['1814', 'Running Speed and Cadence'],
  ['1816', 'Cycling Speed and Cadence'],
  ['1818', 'Cycling Power'],
  ['1819', 'Location and Navigation'],
  ['181c', 'User Data'],
  ['181d', 'Weight Scale'],
  ['1822', 'Pulse Oximeter Service'],
  ['1826', 'Fitness Machine'],
  ['fd6f', 'Exposure Notification (COVID-19)'],
  ['fe9f', 'Google (Fast Pair related)'],
  ['feaa', 'Google Eddystone'],
  ['fe2c', 'Google Fast Pair'],
  ['fd59', 'Samsung'],
  ['fef5', 'Dialog Semiconductor'],
  ['fdcd', 'Qingping/Xiaomi sensors'],
]);

/**
 * Normalize a BLE peripheral into a plain, serializable record
 * containing everything the advertisement tells us.
 *
 * @param {import('@stoprocent/noble').Peripheral} peripheral
 */
export function normalizePeripheral(peripheral) {
  const adv = peripheral.advertisement ?? {};

  const manufacturerData = adv.manufacturerData
    ? Buffer.from(adv.manufacturerData)
    : null;

  let manufacturer = null;
  if (manufacturerData && manufacturerData.length >= 2) {
    const companyId = manufacturerData.readUInt16LE(0);
    manufacturer = {
      companyId: `0x${companyId.toString(16).padStart(4, '0')}`,
      companyName: COMPANY_IDS.get(companyId) ?? null,
      data: manufacturerData.subarray(2).toString('hex'),
      raw: manufacturerData.toString('hex'),
    };
  } else if (manufacturerData) {
    manufacturer = {
      companyId: null,
      companyName: null,
      data: manufacturerData.toString('hex'),
      raw: manufacturerData.toString('hex'),
    };
  }

  const serviceData = (adv.serviceData ?? []).map((entry) => ({
    uuid: entry.uuid,
    name: SERVICE_NAMES.get(String(entry.uuid).toLowerCase()) ?? null,
    data: Buffer.from(entry.data ?? []).toString('hex'),
  }));

  const serviceUuids = (adv.serviceUuids ?? []).map((uuid) => ({
    uuid,
    name: SERVICE_NAMES.get(String(uuid).toLowerCase()) ?? null,
  }));

  return {
    id: peripheral.id,
    address: peripheral.address ?? null,
    addressType: peripheral.addressType ?? null,
    connectable:
      typeof peripheral.connectable === 'boolean' ? peripheral.connectable : null,
    state: peripheral.state ?? null,
    localName: adv.localName ?? null,
    txPowerLevel: adv.txPowerLevel ?? null,
    serviceUuids,
    solicitedServiceUuids: adv.solicitedServiceUuids ?? [],
    serviceData,
    manufacturer,
  };
}

/**
 * Accumulate repeated advertisements for one peripheral.
 */
export class DeviceRecord {
  constructor(peripheral) {
    this.peripheral = peripheral;
    this.rssi = peripheral.rssi;
    this.rssiMin = peripheral.rssi;
    this.rssiMax = peripheral.rssi;
    this.advertisementCount = 1;
    this.firstSeen = new Date();
    this.lastSeen = new Date();
  }

  update(peripheral) {
    this.peripheral = peripheral;
    this.rssi = peripheral.rssi;
    this.rssiMin = Math.min(this.rssiMin, peripheral.rssi);
    this.rssiMax = Math.max(this.rssiMax, peripheral.rssi);
    this.advertisementCount += 1;
    this.lastSeen = new Date();
  }

  toJSON() {
    return {
      ...normalizePeripheral(this.peripheral),
      rssi: {
        latest: this.rssi,
        min: this.rssiMin,
        max: this.rssiMax,
      },
      advertisementCount: this.advertisementCount,
      firstSeen: this.firstSeen.toISOString(),
      lastSeen: this.lastSeen.toISOString(),
    };
  }
}
