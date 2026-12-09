import type {
  DptCode,
  KnxProject,
  KnxTelegram,
  KnxVirtualBusDeviceSummary,
} from '../types/knx.ts';
import {
  groupAddressToUint16,
  parseGroupAddress,
  parsePhysicalAddress,
} from '../utils/knxDpt.ts';
import { compileDeviceMemoryImage } from '../utils/knxMemoryImage.ts';
import { resolveKnxManufacturerName } from '../utils/knxManufacturers.ts';
import {
  APCI_DEVICE_DESCRIPTOR_READ,
  APCI_DEVICE_DESCRIPTOR_RESPONSE,
  APCI_FUNCTION_PROPERTY_COMMAND,
  APCI_FUNCTION_PROPERTY_STATE_RESPONSE,
  APCI_INDIVIDUAL_ADDR_READ,
  APCI_INDIVIDUAL_ADDR_RESPONSE,
  APCI_INDIVIDUAL_ADDR_WRITE,
  APCI_MEMORY_READ,
  APCI_MEMORY_RESPONSE,
  APCI_MEMORY_WRITE,
  APCI_PROPERTY_VALUE_READ,
  APCI_PROPERTY_VALUE_RESPONSE,
  APCI_RESTART,
  TPCI_ACK_BASE,
  TPCI_CONNECT,
  TPCI_DISCONNECT,
  buildManagementCemiFrame,
  paToUint16,
  parseManagementCemiFrame,
  uint16ToPa,
} from '../utils/knxCemiManagement.ts';

export interface VirtualDeviceState {
  id: string;
  physicalAddress: string;
  name: string;
  manufacturerCode: number;
  maskVersion: string;
  serialNumberHex: string;
  hardwareTypeHex: string;
  programmingMode: boolean;
  hasOpenKnxOfm: boolean;
  addressTableAddress: number;
  associationTableAddress: number;
  groupAddresses: string[];
  associations: Array<{ tsap: number; asap: number }>;
  memory: Uint8Array;
  txSeq: number;
}

const DEFAULT_ADDR_TABLE_ADDR = 0x4000;
const DEFAULT_ASSOC_TABLE_ADDR = 0x4040;

function hexStrToBytes(hex: string): number[] {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  const out: number[] = [];
  for (let i = 0; i + 1 < clean.length; i += 2) {
    out.push(Number.parseInt(clean.slice(i, i + 2), 16));
  }
  return out;
}

function writeSystemBTablesIntoMemory(dev: VirtualDeviceState): void {
  const ownPa = paToUint16(dev.physicalAddress);
  const gas = dev.groupAddresses
    .map((addr) => parseGroupAddress(addr))
    .filter((p): p is NonNullable<typeof p> => Boolean(p))
    .map((p) => groupAddressToUint16(p.main, p.middle, p.sub));

  // AddressTable (System B): [count_hi, count_lo, ownPA_hi, ownPA_lo, ga1_hi, ga1_lo, ...]
  const addrCount = 1 + gas.length;
  const addrBase = dev.addressTableAddress;
  dev.memory[addrBase] = (addrCount >> 8) & 0xff;
  dev.memory[addrBase + 1] = addrCount & 0xff;
  dev.memory[addrBase + 2] = (ownPa >> 8) & 0xff;
  dev.memory[addrBase + 3] = ownPa & 0xff;
  gas.forEach((gaVal, idx) => {
    const pos = addrBase + 4 + idx * 2;
    if (pos + 1 < dev.memory.length) {
      dev.memory[pos] = (gaVal >> 8) & 0xff;
      dev.memory[pos + 1] = gaVal & 0xff;
    }
  });

  // AssociationTable (System B): [count_hi, count_lo, tsap_hi, tsap_lo, asap_hi, asap_lo, ...]
  const assocBase = dev.associationTableAddress;
  const assocs =
    dev.associations.length > 0
      ? dev.associations
      : gas.map((_, idx) => ({ tsap: idx + 1, asap: idx }));
  dev.memory[assocBase] = (assocs.length >> 8) & 0xff;
  dev.memory[assocBase + 1] = assocs.length & 0xff;
  assocs.forEach((a, idx) => {
    const pos = assocBase + 2 + idx * 4;
    if (pos + 3 < dev.memory.length) {
      dev.memory[pos] = (a.tsap >> 8) & 0xff;
      dev.memory[pos + 1] = a.tsap & 0xff;
      dev.memory[pos + 2] = (a.asap >> 8) & 0xff;
      dev.memory[pos + 3] = a.asap & 0xff;
    }
  });
}

function makeDefaultVirtualDevices(): VirtualDeviceState[] {
  const specs: Array<{
    id: string;
    pa: string;
    name: string;
    mfg: number;
    mask: string;
    serial: string;
    hw: string;
    progMode: boolean;
    ofm: boolean;
    gas: string[];
    assocs: Array<{ tsap: number; asap: number }>;
  }> = [
    {
      id: 'VDEV-1',
      pa: '1.1.1',
      name: 'MDT Schaltaktor AKS-0816.03 (Virtuell)',
      mfg: 0x0083,
      mask: '07B0',
      serial: '00 83 11 01 00 01',
      hw: '00 83 08 16 00 03',
      progMode: false,
      ofm: false,
      gas: ['1/0/1', '1/0/2', '1/0/3'],
      assocs: [
        { tsap: 1, asap: 0 },
        { tsap: 2, asap: 1 },
        { tsap: 3, asap: 2 },
      ],
    },
    {
      id: 'VDEV-2',
      pa: '1.1.2',
      name: 'OpenKNX Präsenzmelder + OFM (Virtuell)',
      mfg: 0x00fa,
      mask: '07B0',
      serial: '00 FA 20 26 01 02',
      hw: '00 FA 01 00 00 01',
      progMode: false,
      ofm: true,
      gas: ['1/0/1', '1/1/10'],
      assocs: [
        { tsap: 1, asap: 1 },
        { tsap: 2, asap: 2 },
      ],
    },
    {
      id: 'VDEV-3',
      pa: '1.1.3',
      name: 'Gira Tastsensor 4 (Virtuell)',
      mfg: 0x0008,
      mask: '07B0',
      serial: '00 08 44 10 01 03',
      hw: '00 08 50 04 00 01',
      progMode: false,
      ofm: false,
      gas: ['1/0/1', '1/0/2'],
      assocs: [
        { tsap: 1, asap: 0 },
        { tsap: 2, asap: 1 },
      ],
    },
    {
      id: 'VDEV-4',
      pa: '1.1.4',
      name: 'Weinzierl KNX IP Interface 731 (Virtuell)',
      mfg: 0x00c5,
      mask: '57B0',
      serial: '00 C5 07 31 01 04',
      hw: '00 C5 07 31 00 02',
      progMode: false,
      ofm: false,
      gas: [],
      assocs: [],
    },
    {
      id: 'VDEV-NEW',
      pa: '1.1.250',
      name: 'Unprogrammiertes Testgerät (Prog-LED an)',
      mfg: 0x00fa,
      mask: '07B0',
      serial: '00 FA FF FF 00 FA',
      hw: '00 FA 00 01 00 01',
      progMode: true,
      ofm: true,
      gas: [],
      assocs: [],
    },
  ];

  return specs.map((s) => {
    const dev: VirtualDeviceState = {
      id: s.id,
      physicalAddress: s.pa,
      name: s.name,
      manufacturerCode: s.mfg,
      maskVersion: s.mask,
      serialNumberHex: s.serial,
      hardwareTypeHex: s.hw,
      programmingMode: s.progMode,
      hasOpenKnxOfm: s.ofm,
      addressTableAddress: DEFAULT_ADDR_TABLE_ADDR,
      associationTableAddress: DEFAULT_ASSOC_TABLE_ADDR,
      groupAddresses: [...s.gas],
      associations: [...s.assocs],
      memory: new Uint8Array(0x8000),
      txSeq: 0,
    };
    writeSystemBTablesIntoMemory(dev);
    // Realistic demo application parameter bytes at 0x4080
    dev.memory[0x4080] = 0x01;
    dev.memory[0x4081] = 0x2c;
    dev.memory[0x4082] = 0x55;
    dev.memory[0x4083] = 0xaa;
    return dev;
  });
}

function guessManufacturerCode(mfgName: string): number {
  const lower = mfgName.toLowerCase();
  if (lower.includes('mdt')) return 0x0083;
  if (lower.includes('openknx')) return 0x00fa;
  if (lower.includes('selfbus')) return 0x0100;
  if (lower.includes('gira')) return 0x0008;
  if (lower.includes('jung')) return 0x0004;
  if (lower.includes('abb')) return 0x0002;
  if (lower.includes('weinzierl')) return 0x00c5;
  if (lower.includes('siemens')) return 0x0001;
  if (lower.includes('theben')) return 0x0048;
  return 0x00fa;
}

/**
 * In-process Rest-Bus KNX simulator answering real TPCI/APCI management cEMI frames
 * and group value read/write requests without physical KNX hardware.
 */
export class VirtualKnxBus {
  private devices = new Map<string, VirtualDeviceState>();
  private groupState = new Map<string, { dpt: DptCode; rawHex: string }>();

  constructor() {
    this.resetDefaults();
  }

  resetDefaults(): void {
    this.devices.clear();
    this.groupState.clear();
    for (const dev of makeDefaultVirtualDevices()) {
      this.devices.set(dev.physicalAddress, dev);
    }
    this.groupState.set('1/0/1', { dpt: '1.001', rawHex: '01' });
    this.groupState.set('1/0/2', { dpt: '5.001', rawHex: '80' });
    this.groupState.set('1/1/10', { dpt: '9.004', rawHex: '2C E8' });
  }

  listDevices(): KnxVirtualBusDeviceSummary[] {
    return Array.from(this.devices.values())
      .sort((a, b) => paToUint16(a.physicalAddress) - paToUint16(b.physicalAddress))
      .map((d) => {
        const mfgId = `M-${d.manufacturerCode.toString(16).toUpperCase().padStart(4, '0')}`;
        return {
          id: d.id,
          physicalAddress: d.physicalAddress,
          name: d.name,
          manufacturerId: mfgId,
          manufacturerName: resolveKnxManufacturerName(mfgId),
          maskVersion: d.maskVersion,
          serialNumberHex: d.serialNumberHex,
          programmingMode: d.programmingMode,
          groupAddresses: [...d.groupAddresses],
          hasOpenKnxOfm: d.hasOpenKnxOfm,
        };
      });
  }

  toggleProgrammingMode(physicalAddress: string, forcedState?: boolean): boolean {
    const dev = this.devices.get(physicalAddress);
    if (!dev) {
      throw new Error(`Virtuelles Gerät ${physicalAddress} nicht gefunden.`);
    }
    dev.programmingMode = forcedState !== undefined ? forcedState : !dev.programmingMode;
    return dev.programmingMode;
  }

  seedFromProject(project: KnxProject): KnxVirtualBusDeviceSummary[] {
    this.devices.clear();
    const gaById = new Map(project.groupAddresses.map((g) => [g.id, g]));

    for (let idx = 0; idx < project.devices.length; idx++) {
      const dev = project.devices[idx];
      const pa = `${dev.areaAddress}.${dev.lineAddress}.${dev.deviceAddress}`;
      const mfgCode = dev.memoryMap?.manufacturerCode ?? guessManufacturerCode(dev.manufacturer);
      const mask = (dev.memoryMap?.maskVersion || (dev.medium === 'IP' ? '57B0' : '07B0'))
        .replace(/^MV-/i, '')
        .toUpperCase();

      const uniqueGas: string[] = [];
      const seenGa = new Set<string>();
      const associations: Array<{ tsap: number; asap: number }> = [];

      for (const co of dev.comObjects) {
        for (const gaId of co.groupAddressIds) {
          const ga = gaById.get(gaId);
          if (!ga) continue;
          if (!seenGa.has(ga.address)) {
            seenGa.add(ga.address);
            uniqueGas.push(ga.address);
          }
          const tsap = uniqueGas.indexOf(ga.address) + 1;
          associations.push({ tsap, asap: co.number });
        }
      }

      const mem = new Uint8Array(0x8000);
      const compiled = compileDeviceMemoryImage(dev, project);
      let addrTableAddr = DEFAULT_ADDR_TABLE_ADDR;
      let assocTableAddr = DEFAULT_ASSOC_TABLE_ADDR;

      if (compiled.canWriteApplicationMemory) {
        for (const op of compiled.writes) {
          const bytes = hexStrToBytes(op.dataHex);
          for (let i = 0; i < bytes.length; i++) {
            const addr = (op.address + i) & 0xffff;
            if (addr < mem.length) mem[addr] = bytes[i];
          }
        }
        const firstSeg = dev.memoryMap?.segments[0];
        const segBase = firstSeg
          ? firstSeg.isRelative
            ? firstSeg.offset > 0
              ? firstSeg.offset
              : 0x4000
            : firstSeg.address ?? firstSeg.offset ?? 0x0100
          : 0x4000;
        if (dev.memoryMap?.addressTable) {
          addrTableAddr = segBase + dev.memoryMap.addressTable.offset;
        }
        if (dev.memoryMap?.associationTable) {
          assocTableAddr = segBase + dev.memoryMap.associationTable.offset;
        }
      }

      const serialSuffix = (idx + 1).toString(16).toUpperCase().padStart(2, '0');
      const vDev: VirtualDeviceState = {
        id: dev.id,
        physicalAddress: pa,
        name: dev.name,
        manufacturerCode: mfgCode,
        maskVersion: mask,
        serialNumberHex: `${mfgCode.toString(16).toUpperCase().padStart(4, '0').slice(0, 2)} ${mfgCode
          .toString(16)
          .toUpperCase()
          .padStart(4, '0')
          .slice(2, 4)} 20 26 00 ${serialSuffix}`,
        hardwareTypeHex: `00 01 00 ${serialSuffix} 00 01`,
        programmingMode: false,
        hasOpenKnxOfm:
          mfgCode === 0x00fa || /openknx|ofm/i.test(`${dev.manufacturer} ${dev.name} ${dev.description}`),
        addressTableAddress: addrTableAddr,
        associationTableAddress: assocTableAddr,
        groupAddresses: uniqueGas,
        associations,
        memory: mem,
        txSeq: 0,
      };

      if (!compiled.canWriteApplicationMemory) {
        writeSystemBTablesIntoMemory(vDev);
      }

      this.devices.set(pa, vDev);
    }

    return this.listDevices();
  }

  /**
   * Processes an outgoing cEMI L_Data.req frame and returns simulated L_Data.ind responses.
   */
  handleOutgoingCemi(cemi: Buffer): Buffer[] {
    const parsed = parseManagementCemiFrame(cemi);
    if (!parsed) return [];
    const responses: Buffer[] = [];
    const clientPaUint16 = paToUint16(parsed.srcPa);

    // Helper to build an L_Data.ind (0x29) frame back from a virtual device
    const makeInd = (opts: {
      srcPa: string;
      dstUint16: number;
      isGroupDestination: boolean;
      tpciByte: number;
      apci10?: number;
      apciLowData?: number;
      payload?: Uint8Array;
    }): Buffer => {
      const frame = buildManagementCemiFrame({
        ...opts,
        prioritySystem: true,
      });
      frame[0] = 0x29; // L_Data.ind
      return frame;
    };

    // Broadcast management commands (A_IndividualAddress_Read / Write)
    if (parsed.isGroup && parsed.dstAddrUint16 === 0x0000) {
      if (parsed.apci10 === APCI_INDIVIDUAL_ADDR_READ) {
        for (const dev of this.devices.values()) {
          if (dev.programmingMode) {
            responses.push(
              makeInd({
                srcPa: dev.physicalAddress,
                dstUint16: 0x0000,
                isGroupDestination: true,
                tpciByte: 0x00,
                apci10: APCI_INDIVIDUAL_ADDR_RESPONSE,
              })
            );
          }
        }
        return responses;
      }

      if (parsed.apci10 === APCI_INDIVIDUAL_ADDR_WRITE && parsed.data.length >= 2) {
        const newPa = uint16ToPa(parsed.data.readUInt16BE(0));
        const inProg = Array.from(this.devices.values()).find((d) => d.programmingMode);
        if (inProg) {
          this.devices.delete(inProg.physicalAddress);
          inProg.physicalAddress = newPa;
          writeSystemBTablesIntoMemory(inProg);
          this.devices.set(newPa, inProg);
        }
        return responses;
      }
      return responses;
    }

    if (parsed.isGroup) return responses;

    // Point-to-Point management frame
    const targetPa = uint16ToPa(parsed.dstAddrUint16);
    const dev = this.devices.get(targetPa);
    if (!dev || !parsePhysicalAddress(targetPa)) return responses;

    if (parsed.isControl) {
      if (parsed.tpciByte === TPCI_CONNECT) {
        dev.txSeq = 0;
      }
      return responses;
    }

    if (!parsed.isConnectedData) return responses;

    // Send T_ACK for client's connected frame
    responses.push(
      makeInd({
        srcPa: dev.physicalAddress,
        dstUint16: clientPaUint16,
        isGroupDestination: false,
        tpciByte: TPCI_ACK_BASE | ((parsed.seq & 0x0f) << 2),
      })
    );

    const nextTpciData = () => {
      const s = dev.txSeq;
      dev.txSeq = (dev.txSeq + 1) & 0x0f;
      return 0x40 | (s << 2);
    };

    if (parsed.apci10 === APCI_DEVICE_DESCRIPTOR_READ) {
      const maskNum = Number.parseInt(dev.maskVersion.replace(/^MV-/i, ''), 16) || 0x07b0;
      const payload = Buffer.alloc(2);
      payload.writeUInt16BE(maskNum & 0xffff, 0);
      responses.push(
        makeInd({
          srcPa: dev.physicalAddress,
          dstUint16: clientPaUint16,
          isGroupDestination: false,
          tpciByte: nextTpciData(),
          apci10: APCI_DEVICE_DESCRIPTOR_RESPONSE,
          payload,
        })
      );
      return responses;
    }

    if (parsed.apci10 === APCI_PROPERTY_VALUE_READ && parsed.data.length >= 4) {
      const objIdx = parsed.data[0];
      const propId = parsed.data[1];
      let propBytes: Buffer | null = null;

      if (objIdx === 0 && propId === 12) {
        propBytes = Buffer.alloc(2);
        propBytes.writeUInt16BE(dev.manufacturerCode & 0xffff, 0);
      } else if (objIdx === 0 && propId === 11) {
        propBytes = Buffer.from(hexStrToBytes(dev.serialNumberHex));
      } else if (objIdx === 0 && propId === 78) {
        propBytes = Buffer.from(hexStrToBytes(dev.hardwareTypeHex));
      } else if ((objIdx === 1 || objIdx === 2 || objIdx === 3) && propId === 5) {
        // PID_LOAD_STATE_CONTROL = 2 (Loaded)
        propBytes = Buffer.from([0x02]);
      } else if (objIdx === 1 && propId === 7) {
        // PID_TABLE_REFERENCE (AddressTable)
        propBytes = Buffer.alloc(4);
        propBytes.writeUInt32BE(dev.addressTableAddress >>> 0, 0);
      } else if (objIdx === 2 && propId === 7) {
        // PID_TABLE_REFERENCE (AssociationTable)
        propBytes = Buffer.alloc(4);
        propBytes.writeUInt32BE(dev.associationTableAddress >>> 0, 0);
      }

      if (propBytes) {
        const respPayload = Buffer.concat([
          Buffer.from([objIdx, propId, 0x10, 0x01]),
          propBytes,
        ]);
        responses.push(
          makeInd({
            srcPa: dev.physicalAddress,
            dstUint16: clientPaUint16,
            isGroupDestination: false,
            tpciByte: nextTpciData(),
            apci10: APCI_PROPERTY_VALUE_RESPONSE,
            payload: respPayload,
          })
        );
      }
      return responses;
    }

    if (parsed.apci10 === APCI_MEMORY_READ && parsed.data.length >= 2) {
      const count = Math.max(1, Math.min(12, parsed.apciLow6 || 1));
      const addr = parsed.data.readUInt16BE(0);
      const slice = Buffer.alloc(count);
      for (let i = 0; i < count; i++) {
        const pos = (addr + i) & 0xffff;
        slice[i] = pos < dev.memory.length ? dev.memory[pos] : 0xff;
      }
      const respPayload = Buffer.concat([parsed.data.subarray(0, 2), slice]);
      responses.push(
        makeInd({
          srcPa: dev.physicalAddress,
          dstUint16: clientPaUint16,
          isGroupDestination: false,
          tpciByte: nextTpciData(),
          apci10: APCI_MEMORY_RESPONSE,
          apciLowData: count,
          payload: respPayload,
        })
      );
      return responses;
    }

    if (parsed.apci10 === APCI_MEMORY_WRITE && parsed.data.length >= 3) {
      const addr = parsed.data.readUInt16BE(0);
      const dataBytes = parsed.data.subarray(2);
      for (let i = 0; i < dataBytes.length; i++) {
        const pos = (addr + i) & 0xffff;
        if (pos < dev.memory.length) {
          dev.memory[pos] = dataBytes[i];
        }
      }
      return responses;
    }

    if (parsed.apci10 === APCI_FUNCTION_PROPERTY_COMMAND && parsed.data.length >= 2) {
      const objIdx = parsed.data[0];
      const propId = parsed.data[1];
      if (objIdx === 159 && dev.hasOpenKnxOfm) {
        let outBytes: Buffer;
        if (propId === 100) {
          outBytes = Buffer.from([159, 100, 0x00, ...Buffer.from('OFM 1.4.2-sim')]);
        } else if (propId === 80) {
          outBytes = Buffer.from([
            159,
            80,
            0x00,
            ...Buffer.from('device.xml\nknx_params.bin\ntrace.log'),
          ]);
        } else {
          outBytes = Buffer.from([159, propId, 0x01]);
        }
        responses.push(
          makeInd({
            srcPa: dev.physicalAddress,
            dstUint16: clientPaUint16,
            isGroupDestination: false,
            tpciByte: nextTpciData(),
            apci10: APCI_FUNCTION_PROPERTY_STATE_RESPONSE,
            payload: outBytes,
          })
        );
      }
      return responses;
    }

    if (parsed.apci10 === APCI_RESTART) {
      dev.programmingMode = false;
      return responses;
    }

    return responses;
  }

  /**
   * Handles virtual GroupValueWrite / GroupValueRead telegrams on the rest bus.
   */
  handleGroupTelegram(opts: {
    destinationAddress: string;
    apci: KnxTelegram['apci'];
    dpt: DptCode;
    rawHex: string;
  }): { responderPa: string; dpt: DptCode; rawHex: string } | null {
    if (opts.apci === 'GroupValueWrite' || opts.apci === 'GroupValueResponse') {
      if (opts.rawHex && opts.rawHex !== '—') {
        this.groupState.set(opts.destinationAddress, {
          dpt: opts.dpt,
          rawHex: opts.rawHex,
        });
      }
      return null;
    }

    if (opts.apci === 'GroupValueRead') {
      const owner =
        Array.from(this.devices.values()).find((d) =>
          d.groupAddresses.includes(opts.destinationAddress)
        ) ?? Array.from(this.devices.values())[0];
      if (!owner) return null;
      const cached = this.groupState.get(opts.destinationAddress);
      return {
        responderPa: owner.physicalAddress,
        dpt: cached?.dpt ?? opts.dpt,
        rawHex: cached?.rawHex ?? '00',
      };
    }

    return null;
  }
}
