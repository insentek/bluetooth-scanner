// Probe process: loading noble and registering a stateChange listener
// initializes CoreBluetooth, which triggers a macOS TCC privacy check. If the
// responsible process lacks a Bluetooth usage description, TCC kills this
// process with SIGABRT before it can exit(0). The parent watches for that
// signal to decide whether BLE access is safe.
import noble from '@stoprocent/noble';

// noble initializes the OS BLE stack lazily on the first stateChange listener.
noble.on('stateChange', () => {});

setTimeout(() => process.exit(0), 2000);
