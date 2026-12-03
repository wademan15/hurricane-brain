/**
 * PolarH10: live chest strap over the standard Heart Rate Service. Works with any strap that
 * implements the SIG Heart Rate Service; the Polar H10 is the target and the default filter
 * accepts any heart rate device.
 */
import { BleSource, type BleSourceOptions } from '../ble';
import type { DeviceInput } from '../types';
import { DeviceSlot } from '../types';
import { BATTERY_LEVEL, BATTERY_SERVICE, HEART_RATE_MEASUREMENT, HEART_RATE_SERVICE } from './hrm';
import { ChestStrapPipeline } from './pipeline';
import { PMD_CONTROL_UUID, PMD_DATA_UUID, PMD_SERVICE, PMD_START_ECG } from './pmd';

export interface PolarH10Options extends BleSourceOptions {
  /** Only list devices whose name starts with "Polar". Default false (any heart rate strap). */
  polarOnly?: boolean;
}

export class PolarH10 extends BleSource {
  readonly kind = 'chest_strap' as const;
  protected readonly slot = DeviceSlot.CHEST_STRAP;
  readonly pipeline: ChestStrapPipeline;
  private readonly popts: PolarH10Options;

  static requestOptions(polarOnly = false): RequestDeviceOptions {
    return {
      filters: polarOnly ? [{ namePrefix: 'Polar', services: [HEART_RATE_SERVICE] }] : [{ services: [HEART_RATE_SERVICE] }],
      optionalServices: [BATTERY_SERVICE, PMD_SERVICE],
    };
  }

  constructor(opts: PolarH10Options) {
    // A strap notifies about once a second; allow several missed beats before calling it stalled.
    super({ watchdogMs: 10000, ...opts });
    this.popts = opts;
    this.pipeline = new ChestStrapPipeline((type, ev) => this.em.emit(type, ev), opts.clock);
  }

  protected requestOptions(): RequestDeviceOptions {
    return PolarH10.requestOptions(this.popts.polarOnly);
  }

  protected decode(input: DeviceInput): void {
    this.pipeline.push(input);
  }

  protected async setup(server: BluetoothRemoteGATTServer): Promise<void> {
    const hrs = await server.getPrimaryService(HEART_RATE_SERVICE);
    const hrm = await hrs.getCharacteristic(HEART_RATE_MEASUREMENT);
    this.linkConnected({ name: this.deviceName });
    try {
      const bas = await server.getPrimaryService(BATTERY_SERVICE);
      const level = await bas.getCharacteristic(BATTERY_LEVEL);
      this.recordRead(level, await level.readValue());
      if (level.properties.notify) await this.subscribe(level, false);
    } catch {
      // battery service is optional
    }
    await this.subscribe(hrm, true);
    await this.startEcg(server);
  }

  /**
   * Polar straps only: start the raw ECG stream (PMD service) for the calibration recorder.
   * Optional: any failure (another strap, an older firmware, the stream already taken by
   * another app) leaves the heart rate link as it is.
   */
  private async startEcg(server: BluetoothRemoteGATTServer): Promise<void> {
    try {
      const pmd = await server.getPrimaryService(PMD_SERVICE);
      const cp = await pmd.getCharacteristic(PMD_CONTROL_UUID);
      const data = await pmd.getCharacteristic(PMD_DATA_UUID);
      await this.subscribe(cp, false);
      await this.subscribe(data, false);
      await cp.writeValueWithResponse(PMD_START_ECG);
    } catch (e) {
      console.info('Chest strap ECG stream not started:', String(e));
    }
  }
}
