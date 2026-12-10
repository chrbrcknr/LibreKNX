import type {
  DeviceProgrammingStatus,
  KnxBusDeviceInfo,
  KnxBusMemoryReadResult,
  KnxBusProgramResult,
  KnxBusProgramStepResult,
  KnxDevice,
  KnxOpenKnxFileTransferInfo,
  KnxProject,
} from '../types/knx.ts';
import {
  isSystemBMaskVersion,
  parseAddressTableBytes,
  parseAssociationTableBytes,
} from '../utils/knxBusRecovery.ts';
import {
  APCI_DEVICE_DESCRIPTOR_READ,
  APCI_DEVICE_DESCRIPTOR_RESPONSE,
  APCI_FUNCTION_PROPERTY_COMMAND,
  APCI_FUNCTION_PROPERTY_STATE_READ,
  APCI_FUNCTION_PROPERTY_STATE_RESPONSE,
  APCI_INDIVIDUAL_ADDR_READ,
  APCI_INDIVIDUAL_ADDR_RESPONSE,
  APCI_INDIVIDUAL_ADDR_WRITE,
  APCI_MEMORY_READ,
  APCI_MEMORY_RESPONSE,
  APCI_MEMORY_WRITE,
  APCI_PROPERTY_VALUE_READ,
  APCI_PROPERTY_VALUE_RESPONSE,
  APCI_PROPERTY_VALUE_WRITE,
  APCI_RESTART,
  type DecodedManagementCemi,
  TPCI_ACK_BASE,
  TPCI_CONNECT,
  TPCI_DATA_BROADCAST,
  TPCI_DISCONNECT,
  TPCI_NAK_BASE,
  buildManagementCemiFrame,
  paToUint16,
  parseManagementCemiFrame,
  uint16ToPa,
} from '../utils/knxCemiManagement.ts';
import { compileDeviceMemoryImage } from '../utils/knxMemoryImage.ts';
import { KnxGatewayService, bytesToHex, hexToBytes } from './knxGateway.ts';

export {
  APCI_DEVICE_DESCRIPTOR_READ,
  APCI_DEVICE_DESCRIPTOR_RESPONSE,
  APCI_FUNCTION_PROPERTY_COMMAND,
  APCI_FUNCTION_PROPERTY_STATE_READ,
  APCI_FUNCTION_PROPERTY_STATE_RESPONSE,
  APCI_INDIVIDUAL_ADDR_READ,
  APCI_INDIVIDUAL_ADDR_RESPONSE,
  APCI_INDIVIDUAL_ADDR_WRITE,
  APCI_MEMORY_READ,
  APCI_MEMORY_RESPONSE,
  APCI_MEMORY_WRITE,
  APCI_PROPERTY_VALUE_READ,
  APCI_PROPERTY_VALUE_RESPONSE,
  APCI_PROPERTY_VALUE_WRITE,
  APCI_RESTART,
  TPCI_ACK_BASE,
  TPCI_CONNECT,
  TPCI_DATA_BROADCAST,
  TPCI_DISCONNECT,
  TPCI_NAK_BASE,
  buildManagementCemiFrame,
  paToUint16,
  parseManagementCemiFrame,
  uint16ToPa,
  type DecodedManagementCemi,
};

export class KnxDeviceProgrammer {
  private readonly gateway: KnxGatewayService;

  constructor(gateway: KnxGatewayService) {
    this.gateway = gateway;
  }

  private assertReadyForManagement(): { srcPa: string } {
    const status = this.gateway.getStatus();
    if (!status.connected) {
      throw new Error(
        'Kein aktives KNX-Gateway verbunden. Bitte zuerst unter IP-Interface per KNXnet/IP Tunneling, Routing oder Virtuellem Test-Bus verbinden.'
      );
    }
    if (status.mode !== 'tunneling' && status.mode !== 'routing' && status.mode !== 'virtual') {
      throw new Error(
        `Geräte-Management erfordert KNXnet/IP Tunneling, Routing oder Virtuellen Test-Bus (aktueller Modus: ${status.mode}).`
      );
    }
    return { srcPa: status.assignedPa || '1.1.254' };
  }

  private collectIncomingFrames(
    timeoutMs: number,
    predicate: (frame: DecodedManagementCemi) => boolean,
    stopOnFirst = true
  ): Promise<DecodedManagementCemi[]> {
    return new Promise((resolve) => {
      const matches: DecodedManagementCemi[] = [];
      let done = false;

      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.gateway.off('cemi', onCemi);
        resolve(matches);
      };

      const onCemi = (buf: Buffer) => {
        const parsed = parseManagementCemiFrame(buf);
        if (!parsed) return;
        // Accept L_Data.ind (0x29) from bus
        if (parsed.msgCode !== 0x29) return;
        if (!predicate(parsed)) return;
        matches.push(parsed);
        if (stopOnFirst) finish();
      };

      const timer = setTimeout(finish, timeoutMs);
      this.gateway.on('cemi', onCemi);
    });
  }

  /**
   * Broadcasts A_IndividualAddress_Read (0x0100) to discover any KNX devices currently in Programming Mode.
   */
  async scanProgrammingMode(timeoutMs = 2000): Promise<string[]> {
    const { srcPa } = this.assertReadyForManagement();
    const waitPromise = this.collectIncomingFrames(
      timeoutMs,
      (f) => f.apci10 === APCI_INDIVIDUAL_ADDR_RESPONSE,
      false
    );

    const req = buildManagementCemiFrame({
      srcPa,
      dstUint16: 0x0000,
      isGroupDestination: true,
      tpciByte: TPCI_DATA_BROADCAST,
      apci10: APCI_INDIVIDUAL_ADDR_READ,
    });
    this.gateway.sendRawCemi(req);

    const frames = await waitPromise;
    return Array.from(new Set(frames.map((f) => f.srcPa)));
  }

  /**
   * Assigns a physical address (`A_IndividualAddress_Write`) to the single device currently in Programming Mode.
   */
  async writeIndividualAddress(targetPa: string): Promise<{ ok: boolean; steps: KnxBusProgramStepResult[] }> {
    const { srcPa } = this.assertReadyForManagement();
    const targetUint16 = paToUint16(targetPa);
    const steps: KnxBusProgramStepResult[] = [];
    let order = 1;

    const activeProgDevices = await this.scanProgrammingMode(1200);
    if (activeProgDevices.length === 0) {
      steps.push({
        order: order++,
        service: 'A_IndividualAddress_Read',
        detail: `Kein Gerät im Programmiermodus gefunden. Bitte Programmier-Taste am Gerät drücken (rote LED an).`,
        ok: false,
      });
      return { ok: false, steps };
    }

    if (activeProgDevices.length > 1) {
      steps.push({
        order: order++,
        service: 'A_IndividualAddress_Read',
        detail: `Mehr als ein Gerät im Programmiermodus erkannt (${activeProgDevices.join(', ')}). Aus Sicherheitsgründen abgebrochen.`,
        ok: false,
      });
      return { ok: false, steps };
    }

    steps.push({
      order: order++,
      service: 'A_IndividualAddress_Read',
      detail: `Gerät im Programmiermodus erkannt (aktuelle PA: ${activeProgDevices[0]}).`,
      ok: true,
    });

    const paPayload = Buffer.alloc(2);
    paPayload.writeUInt16BE(targetUint16, 0);
    const writeFrame = buildManagementCemiFrame({
      srcPa,
      dstUint16: 0x0000,
      isGroupDestination: true,
      tpciByte: TPCI_DATA_BROADCAST,
      apci10: APCI_INDIVIDUAL_ADDR_WRITE,
      payload: paPayload,
    });
    this.gateway.sendRawCemi(writeFrame);

    steps.push({
      order: order++,
      service: 'A_IndividualAddress_Write',
      detail: `Physikalische Adresse ${targetPa} per Broadcast zugewiesen.`,
      ok: true,
      responseHex: bytesToHex(paPayload),
    });

    // Verify new PA responds
    await new Promise((r) => setTimeout(r, 250));
    const afterScan = await this.scanProgrammingMode(1200);
    const verified = afterScan.includes(targetPa);
    steps.push({
      order: order++,
      service: 'A_IndividualAddress_Read (Verify)',
      detail: verified
        ? `Verifikation erfolgreich: Gerät meldet sich nun als PA ${targetPa}.`
        : `Hinweis: Nach PA-Schreibbefehl geantwortet haben: ${afterScan.join(', ') || 'keine Antwort'}.`,
      ok: verified,
    });

    return { ok: verified, steps };
  }

  /**
   * Opens a TPCI T_Connect session to `targetPa` and executes management requests safely.
   */
  private async withConnectedSession<T>(
    targetPa: string,
    fn: (session: {
      sendApciWait: (opts: {
        apci10: number;
        apciLowData?: number;
        payload?: Uint8Array;
        expectedApci10: number;
        timeoutMs?: number;
      }) => Promise<DecodedManagementCemi | null>;
      sendApciNoWait: (opts: {
        apci10: number;
        apciLowData?: number;
        payload?: Uint8Array;
      }) => Promise<void>;
    }) => Promise<T>
  ): Promise<T> {
    const { srcPa } = this.assertReadyForManagement();
    const isVirtual = this.gateway.getStatus().mode === 'virtual';
    const targetUint16 = paToUint16(targetPa);
    let txSeq = 0;

    // 1. T_Connect
    const connectFrame = buildManagementCemiFrame({
      srcPa,
      dstUint16: targetUint16,
      isGroupDestination: false,
      tpciByte: TPCI_CONNECT,
    });
    this.gateway.sendRawCemi(connectFrame);

    // Small settle delay for device TPCI state transition
    await new Promise((r) => setTimeout(r, isVirtual ? 4 : 80));

    const sendAck = (seq: number) => {
      const ack = buildManagementCemiFrame({
        srcPa,
        dstUint16: targetUint16,
        isGroupDestination: false,
        tpciByte: TPCI_ACK_BASE | ((seq & 0x0f) << 2),
      });
      this.gateway.sendRawCemi(ack);
    };

    try {
      return await fn({
        sendApciNoWait: async ({ apci10, apciLowData, payload }) => {
          const seq = txSeq;
          txSeq = (txSeq + 1) & 0x0f;
          const waitAck = this.collectIncomingFrames(
            800,
            (f) => f.srcPa === targetPa && (f.tpciByte & 0xc3) === TPCI_ACK_BASE && f.seq === seq,
            true
          );
          const frame = buildManagementCemiFrame({
            srcPa,
            dstUint16: targetUint16,
            isGroupDestination: false,
            tpciByte: 0x40 | (seq << 2),
            apci10,
            apciLowData,
            payload,
          });
          this.gateway.sendRawCemi(frame);
          await waitAck;
        },
        sendApciWait: async ({ apci10, apciLowData, payload, expectedApci10, timeoutMs = 1500 }) => {
          const seq = txSeq;
          txSeq = (txSeq + 1) & 0x0f;

          const waitResp = this.collectIncomingFrames(
            timeoutMs,
            (f) => f.srcPa === targetPa && f.isConnectedData && f.apci10 === expectedApci10,
            true
          );

          const frame = buildManagementCemiFrame({
            srcPa,
            dstUint16: targetUint16,
            isGroupDestination: false,
            tpciByte: 0x40 | (seq << 2),
            apci10,
            apciLowData,
            payload,
          });
          this.gateway.sendRawCemi(frame);

          const responses = await waitResp;
          if (responses.length === 0) return null;
          sendAck(responses[0].seq);
          return responses[0];
        },
      });
    } finally {
      const disc = buildManagementCemiFrame({
        srcPa,
        dstUint16: targetUint16,
        isGroupDestination: false,
        tpciByte: TPCI_DISCONNECT,
      });
      this.gateway.sendRawCemi(disc);
    }
  }

  /**
   * Reads MaskVersion, Manufacturer ID, Serial Number, and LoadStates from a real device at `targetPa`.
   */
  async readDeviceInfo(
    targetPa: string,
    opts?: { probeTimeoutMs?: number }
  ): Promise<KnxBusDeviceInfo> {
    this.assertReadyForManagement();
    try {
      return await this.withConnectedSession(targetPa, async (sess) => {
        const descResp = await sess.sendApciWait({
          apci10: APCI_DEVICE_DESCRIPTOR_READ,
          apciLowData: 0,
          expectedApci10: APCI_DEVICE_DESCRIPTOR_RESPONSE,
          timeoutMs: opts?.probeTimeoutMs ?? 1500,
        });

        if (!descResp) {
          return {
            physicalAddress: targetPa,
            reachable: false,
            error: `Keine Antwort auf A_DeviceDescriptor_Read von PA ${targetPa}.`,
          };
        }

        const maskVersion =
          descResp.data.length >= 2
            ? descResp.data.readUInt16BE(0).toString(16).toUpperCase().padStart(4, '0')
            : undefined;

        const readProp = async (objIdx: number, propId: number): Promise<Buffer | null> => {
          const payload = Buffer.from([objIdx & 0xff, propId & 0xff, 0x10, 0x01]);
          const resp = await sess.sendApciWait({
            apci10: APCI_PROPERTY_VALUE_READ,
            payload,
            expectedApci10: APCI_PROPERTY_VALUE_RESPONSE,
            timeoutMs: 1000,
          });
          if (!resp || resp.data.length <= 4) return null;
          return resp.data.subarray(4);
        };

        const mfgBuf = await readProp(0, 12);
        const serialBuf = await readProp(0, 11);
        const hwBuf = await readProp(0, 78);
        const lsmAddr = await readProp(1, 5);
        const lsmAssoc = await readProp(2, 5);
        const lsmApp = await readProp(3, 5);

        return {
          physicalAddress: targetPa,
          reachable: true,
          maskVersion,
          manufacturerId:
            mfgBuf && mfgBuf.length >= 2
              ? `M-${mfgBuf.readUInt16BE(0).toString(16).toUpperCase().padStart(4, '0')}`
              : undefined,
          serialNumberHex: serialBuf ? bytesToHex(serialBuf) : undefined,
          hardwareTypeHex: hwBuf ? bytesToHex(hwBuf) : undefined,
          loadStates: {
            addressTable: lsmAddr?.[0],
            associationTable: lsmAssoc?.[0],
            applicationProgram: lsmApp?.[0],
          },
        };
      });
    } catch (err) {
      return {
        physicalAddress: targetPa,
        reachable: false,
        error: err instanceof Error ? err.message : 'Geräteabfrage fehlgeschlagen.',
      };
    }
  }

  /**
   * Reads a contiguous memory range from a real KNX device via chunked `A_Memory_Read` (<= 12 B/frame).
   */
  async readMemoryRange(
    targetPa: string,
    address: number,
    length: number
  ): Promise<KnxBusMemoryReadResult> {
    this.assertReadyForManagement();
    const startAddr = Math.max(0, Math.min(0xffff, Math.trunc(address)));
    const totalLen = Math.max(1, Math.min(256, Math.trunc(length)));
    const collected: number[] = [];

    try {
      await this.withConnectedSession(targetPa, async (sess) => {
        let offset = 0;
        while (offset < totalLen) {
          const chunkLen = Math.min(12, totalLen - offset);
          const curAddr = (startAddr + offset) & 0xffff;
          const addrPayload = Buffer.alloc(2);
          addrPayload.writeUInt16BE(curAddr, 0);

          const resp = await sess.sendApciWait({
            apci10: APCI_MEMORY_READ,
            apciLowData: chunkLen,
            payload: addrPayload,
            expectedApci10: APCI_MEMORY_RESPONSE,
            timeoutMs: 1400,
          });

          if (!resp || resp.data.length < 2) {
            throw new Error(
              `Keine A_Memory_Response ab Adresse 0x${curAddr.toString(16).toUpperCase().padStart(4, '0')}.`
            );
          }
          const chunkBytes = resp.data.subarray(2, 2 + chunkLen);
          for (const b of chunkBytes) {
            collected.push(b);
          }
          offset += chunkLen;
        }
      });

      return {
        physicalAddress: targetPa,
        address: startAddr,
        length: collected.length,
        dataHex: bytesToHex(Buffer.from(collected)),
        bytes: collected,
      };
    } catch (err) {
      return {
        physicalAddress: targetPa,
        address: startAddr,
        length: collected.length,
        dataHex: bytesToHex(Buffer.from(collected)),
        bytes: collected,
        error: err instanceof Error ? err.message : 'Speicher-Lesevorgang fehlgeschlagen.',
      };
    }
  }

  /**
   * Probes physical addresses along a KNX line (`area.line.start..end`, capped at 64 addresses)
   * and enriches reachable devices with Manufacturer ID, MaskVersion, Serial, and LoadStates.
   */
  async scanLineDevices(opts: {
    area: number;
    line: number;
    startDevice: number;
    endDevice: number;
  }): Promise<KnxBusDeviceInfo[]> {
    this.assertReadyForManagement();
    const area = Math.max(0, Math.min(15, Math.trunc(opts.area)));
    const line = Math.max(0, Math.min(15, Math.trunc(opts.line)));
    const start = Math.max(0, Math.min(255, Math.trunc(opts.startDevice)));
    const end = Math.max(0, Math.min(255, Math.trunc(opts.endDevice)));
    if (end < start) {
      throw new Error('End-Geräteadresse muss größer oder gleich der Startadresse sein.');
    }
    if (end - start + 1 > 64) {
      throw new Error('Maximal 64 Geräteadressen pro Bus-Scan-Durchgang erlaubt.');
    }

    const isVirtual = this.gateway.getStatus().mode === 'virtual';
    const probeTimeoutMs = isVirtual ? 25 : 320;
    const found: KnxBusDeviceInfo[] = [];
    for (let dev = start; dev <= end; dev++) {
      const pa = `${area}.${line}.${dev}`;
      const info = await this.readDeviceInfo(pa, { probeTimeoutMs });
      if (info.reachable) {
        found.push(info);
      }
    }
    return found;
  }

  /**
   * Bus-Recovery: reads a device's descriptor, properties, AddressTable, AssociationTable,
   * and OpenKNX OFM capability so missing projects can be reconstructed directly from the bus.
   */
  async recoverDeviceInfo(
    targetPa: string,
    opts?: { probeTimeoutMs?: number }
  ): Promise<KnxBusDeviceInfo> {
    const baseInfo = await this.readDeviceInfo(targetPa, opts);
    if (!baseInfo.reachable) {
      return baseInfo;
    }

    const systemB = isSystemBMaskVersion(baseInfo.maskVersion);
    let addressTableAddress: number | undefined = systemB ? undefined : 0x0116;
    let associationTableAddress: number | undefined = systemB ? undefined : 0x0150;
    let recoveredGroupAddresses: string[] = [];
    let recoveredAssociations: KnxBusDeviceInfo['recoveredAssociations'] = [];
    let hasOpenKnxOfm = false;

    try {
      await this.withConnectedSession(targetPa, async (sess) => {
        const readProp = async (objIdx: number, propId: number): Promise<Buffer | null> => {
          const payload = Buffer.from([objIdx & 0xff, propId & 0xff, 0x10, 0x01]);
          const resp = await sess.sendApciWait({
            apci10: APCI_PROPERTY_VALUE_READ,
            payload,
            expectedApci10: APCI_PROPERTY_VALUE_RESPONSE,
            timeoutMs: 650,
          });
          if (!resp || resp.data.length <= 4) return null;
          return resp.data.subarray(4);
        };

        const readMem = async (addr: number, length: number): Promise<number[]> => {
          const out: number[] = [];
          let offset = 0;
          while (offset < length) {
            const chunkLen = Math.min(12, length - offset);
            const addrBuf = Buffer.alloc(2);
            addrBuf.writeUInt16BE((addr + offset) & 0xffff, 0);
            const resp = await sess.sendApciWait({
              apci10: APCI_MEMORY_READ,
              apciLowData: chunkLen,
              payload: addrBuf,
              expectedApci10: APCI_MEMORY_RESPONSE,
              timeoutMs: 900,
            });
            if (!resp || resp.data.length < 2) break;
            for (const b of resp.data.subarray(2, 2 + chunkLen)) {
              out.push(b);
            }
            offset += chunkLen;
          }
          return out;
        };

        // Read PID_TABLE_REFERENCE (PID 7) for Object 1 (AddressTable) & Object 2 (AssociationTable)
        const addrPtrBuf = await readProp(1, 7);
        if (addrPtrBuf && addrPtrBuf.length >= 4) {
          const ptr = addrPtrBuf.readUInt32BE(0) & 0xffff;
          if (ptr > 0) addressTableAddress = ptr;
        }
        const assocPtrBuf = await readProp(2, 7);
        if (assocPtrBuf && assocPtrBuf.length >= 4) {
          const ptr = assocPtrBuf.readUInt32BE(0) & 0xffff;
          if (ptr > 0) associationTableAddress = ptr;
        }

        if (addressTableAddress !== undefined) {
          const headBytes = await readMem(addressTableAddress, 4);
          const headerLen = systemB ? 2 : 1;
          const rawCount =
            headBytes.length >= headerLen
              ? systemB
                ? ((headBytes[0] & 0xff) << 8) | (headBytes[1] & 0xff)
                : headBytes[0] & 0xff
              : 0;
          if (rawCount > 0 && rawCount <= 128) {
            const totalAddrBytes = Math.min(256, headerLen + rawCount * 2);
            const fullAddrBytes =
              totalAddrBytes <= headBytes.length
                ? headBytes.slice(0, totalAddrBytes)
                : [
                    ...headBytes,
                    ...(await readMem(
                      (addressTableAddress + headBytes.length) & 0xffff,
                      totalAddrBytes - headBytes.length
                    )),
                  ];
            const parsedAddr = parseAddressTableBytes(fullAddrBytes, systemB);
            recoveredGroupAddresses = parsedAddr.groupAddresses;
          }
        }

        if (associationTableAddress !== undefined) {
          const headBytes = await readMem(associationTableAddress, 4);
          const headerLen = systemB ? 2 : 1;
          const entryLen = systemB ? 4 : 2;
          const rawCount =
            headBytes.length >= headerLen
              ? systemB
                ? ((headBytes[0] & 0xff) << 8) | (headBytes[1] & 0xff)
                : headBytes[0] & 0xff
              : 0;
          if (rawCount > 0 && rawCount <= 128) {
            const totalAssocBytes = Math.min(256, headerLen + rawCount * entryLen);
            const fullAssocBytes =
              totalAssocBytes <= headBytes.length
                ? headBytes.slice(0, totalAssocBytes)
                : [
                    ...headBytes,
                    ...(await readMem(
                      (associationTableAddress + headBytes.length) & 0xffff,
                      totalAssocBytes - headBytes.length
                    )),
                  ];
            const rawAssocs = parseAssociationTableBytes(fullAssocBytes, systemB);
            recoveredAssociations = rawAssocs.map((a) => ({
              ...a,
              groupAddress:
                a.tsap >= 1 && a.tsap <= recoveredGroupAddresses.length
                  ? recoveredGroupAddresses[a.tsap - 1]
                  : undefined,
            }));
          }
        }

        // Probe OpenKNX OFM Obj 159
        const isVirtualMode = this.gateway.getStatus().mode === 'virtual';
        const ofmResp = await sess.sendApciWait({
          apci10: APCI_FUNCTION_PROPERTY_COMMAND,
          payload: Buffer.from([159, 100]),
          expectedApci10: APCI_FUNCTION_PROPERTY_STATE_RESPONSE,
          timeoutMs: isVirtualMode ? 30 : 350,
        });
        if (ofmResp && ofmResp.data.length >= 3 && ofmResp.data[2] === 0) {
          hasOpenKnxOfm = true;
        }
      });
    } catch {
      // Partial recovery is still valuable; return base device info with whatever was decoded
    }

    const vList =
      this.gateway.getStatus().mode === 'virtual'
        ? this.gateway.virtualBus.listDevices()
        : [];
    const vMatch = vList.find((v) => v.physicalAddress === targetPa);

    return {
      ...baseInfo,
      addressTableAddress,
      associationTableAddress,
      recoveredGroupAddresses,
      recoveredAssociations,
      recoveredProductName: vMatch?.name,
      hasOpenKnxOfm,
    };
  }

  /**
   * Scans a KNX line (`area.line.start..end`, capped at 64 addresses) and performs Bus-Recovery
   * including AddressTable & AssociationTable extraction for all reachable devices.
   */
  async recoverLineDevices(opts: {
    area: number;
    line: number;
    startDevice: number;
    endDevice: number;
  }): Promise<KnxBusDeviceInfo[]> {
    this.assertReadyForManagement();
    const area = Math.max(0, Math.min(15, Math.trunc(opts.area)));
    const line = Math.max(0, Math.min(15, Math.trunc(opts.line)));
    const start = Math.max(0, Math.min(255, Math.trunc(opts.startDevice)));
    const end = Math.max(0, Math.min(255, Math.trunc(opts.endDevice)));
    if (end < start) {
      throw new Error('End-Geräteadresse muss größer oder gleich der Startadresse sein.');
    }
    if (end - start + 1 > 64) {
      throw new Error('Maximal 64 Geräteadressen pro Bus-Recovery-Durchgang erlaubt.');
    }

    const isVirtual = this.gateway.getStatus().mode === 'virtual';
    const probeTimeoutMs = isVirtual ? 25 : 300;
    const found: KnxBusDeviceInfo[] = [];
    for (let dev = start; dev <= end; dev++) {
      const pa = `${area}.${line}.${dev}`;
      const info = await this.recoverDeviceInfo(pa, { probeTimeoutMs });
      if (info.reachable) {
        found.push(info);
      }
    }
    return found;
  }

  /**
   * Queries OpenKNX `OFM-FileTransferModule` (Interface Object Index 159) via KNX Function Properties
   * (`A_FunctionPropertyCommand` 0x02C7 -> `A_FunctionPropertyStateResponse` 0x02C9).
   */
  async queryOpenKnxFileTransfer(targetPa: string): Promise<KnxOpenKnxFileTransferInfo> {
    this.assertReadyForManagement();
    try {
      return await this.withConnectedSession(targetPa, async (sess) => {
        // Object Index 159 (0x9F), Property 100 (Get Version)
        const verResp = await sess.sendApciWait({
          apci10: APCI_FUNCTION_PROPERTY_COMMAND,
          payload: Buffer.from([159, 100]),
          expectedApci10: APCI_FUNCTION_PROPERTY_STATE_RESPONSE,
          timeoutMs: 1200,
        });

        if (!verResp || verResp.data.length < 3 || verResp.data[2] !== 0) {
          return {
            supported: false,
            error: 'Kein OpenKNX OFM-FileTransferModule (Objekt 159) auf diesem Gerät erkannt.',
          };
        }

        const verBytes = verResp.data.subarray(3);
        const versionHex = verBytes.length > 0 ? bytesToHex(verBytes) : undefined;
        let versionString: string | undefined;
        if (verBytes.length >= 2) {
          const isAscii = verBytes.every((b) => b >= 0x20 && b <= 0x7e);
          versionString = isAscii
            ? verBytes.toString('ascii')
            : `OFM v${verBytes[0]}.${verBytes[1]}${verBytes.length >= 3 ? `.${verBytes[2]}` : ''}`;
        }

        const listing: string[] = [];
        const dirResp = await sess.sendApciWait({
          apci10: APCI_FUNCTION_PROPERTY_COMMAND,
          payload: Buffer.from([159, 80, 0x00]),
          expectedApci10: APCI_FUNCTION_PROPERTY_STATE_RESPONSE,
          timeoutMs: 1000,
        });
        if (dirResp && dirResp.data.length > 3 && dirResp.data[2] === 0) {
          const rawDir = dirResp.data.subarray(3).toString('utf8').replace(/\0+/g, '\n').trim();
          for (const line of rawDir.split('\n')) {
            if (line.trim()) listing.push(line.trim());
          }
        }

        return {
          supported: true,
          versionHex,
          versionString,
          listing,
        };
      });
    } catch (err) {
      return {
        supported: false,
        error: err instanceof Error ? err.message : 'OpenKNX OFM-Abfrage fehlgeschlagen.',
      };
    }
  }

  /**
   * Executes real KNX device programming against the physical bus over the connected gateway.
   */
  async programDevice(
    device: KnxDevice,
    project: KnxProject,
    mode: 'full' | 'partial' | 'pa-only' | 'verify'
  ): Promise<KnxBusProgramResult> {
    const targetPa = `${device.areaAddress}.${device.lineAddress}.${device.deviceAddress}`;
    const steps: KnxBusProgramStepResult[] = [];
    let order = 1;

    const updatedProgramming: Partial<DeviceProgrammingStatus> = {};

    if (mode === 'full' || mode === 'pa-only') {
      const paRes = await this.writeIndividualAddress(targetPa);
      for (const s of paRes.steps) {
        steps.push({ ...s, order: order++ });
      }
      if (paRes.ok) {
        updatedProgramming.Adr = true;
      } else if (mode === 'pa-only') {
        return {
          ok: false,
          physicalAddress: targetPa,
          mode,
          updatedProgramming,
          steps,
          summary: `PA-Zuweisung für ${targetPa} nicht abgeschlossen (Programmier-LED prüfen).`,
        };
      }
    }

    const info = await this.readDeviceInfo(targetPa);
    steps.push({
      order: order++,
      service: 'A_DeviceDescriptor_Read',
      detail: info.reachable
        ? `Gerät ${targetPa} erreichbar (Maske ${info.maskVersion ?? '—'}, Hersteller ${info.manufacturerId ?? '—'}).`
        : info.error || `Gerät ${targetPa} auf dem Bus nicht erreichbar.`,
      ok: info.reachable,
      responseHex: info.maskVersion,
    });

    if (info.reachable) {
      updatedProgramming.Adr = true;
    }

    if (!info.reachable || mode === 'verify' || mode === 'pa-only') {
      return {
        ok: info.reachable,
        physicalAddress: targetPa,
        mode,
        updatedProgramming,
        deviceInfo: info,
        steps,
        summary: info.reachable
          ? `Gerät ${targetPa} erfolgreich auf dem KNX-Bus geprüft (Maske ${info.maskVersion ?? '—'}).`
          : `Gerät ${targetPa} antwortet nicht auf dem KNX-Bus.`,
      };
    }

    const compiled = compileDeviceMemoryImage(device, project);
    if (!compiled.canWriteApplicationMemory) {
      steps.push({
        order: order++,
        service: 'Memory-Image Check',
        detail: compiled.reasonIfUnavailable || 'Kein Memory-Layout vorhanden.',
        ok: false,
      });
      return {
        ok: false,
        physicalAddress: targetPa,
        mode,
        updatedProgramming,
        deviceInfo: info,
        steps,
        summary: `PA & Bus-Erreichbarkeit bestätigt, aber kein Parameter-/GA-Download möglich: unverschlüsseltes .knxprod Memory-Layout fehlt.`,
      };
    }

    let writeOk = true;
    await this.withConnectedSession(targetPa, async (sess) => {
      for (const writeOp of compiled.writes) {
        const bytes = hexToBytes(writeOp.dataHex);
        if (bytes.length === 0 || bytes.length > 12) continue;
        const memPayload = Buffer.alloc(2 + bytes.length);
        memPayload.writeUInt16BE(writeOp.address & 0xffff, 0);
        Buffer.from(bytes).copy(memPayload, 2);

        await sess.sendApciNoWait({
          apci10: APCI_MEMORY_WRITE,
          apciLowData: bytes.length,
          payload: memPayload,
        });

        // Read back first chunk to verify EEPROM write succeeded
        const verifyResp = await sess.sendApciWait({
          apci10: APCI_MEMORY_READ,
          apciLowData: bytes.length,
          payload: memPayload.subarray(0, 2),
          expectedApci10: APCI_MEMORY_RESPONSE,
          timeoutMs: 1200,
        });

        const readBytes = verifyResp && verifyResp.data.length >= 2 ? verifyResp.data.subarray(2) : null;
        const matched = Boolean(readBytes && Buffer.compare(readBytes, Buffer.from(bytes)) === 0);
        if (!matched) writeOk = false;

        steps.push({
          order: order++,
          service: 'A_Memory_Write + Verify',
          detail: `${writeOp.label} @ 0x${writeOp.address.toString(16).toUpperCase().padStart(4, '0')} (${bytes.length} B)`,
          ok: matched,
          responseHex: readBytes ? bytesToHex(readBytes) : undefined,
        });
      }

      await sess.sendApciNoWait({
        apci10: APCI_RESTART,
        apciLowData: 0,
      });
      steps.push({
        order: order++,
        service: 'A_Restart',
        detail: `Gerät ${targetPa} neu gestartet.`,
        ok: true,
      });
    });

    if (writeOk) {
      updatedProgramming.Prg = true;
      updatedProgramming.Par = true;
      updatedProgramming.Grp = true;
      updatedProgramming.Cfg = true;
    }

    return {
      ok: writeOk,
      physicalAddress: targetPa,
      mode,
      updatedProgramming,
      deviceInfo: info,
      steps,
      summary: writeOk
        ? `Download erfolgreich: ${compiled.totalBytes} Bytes (${compiled.parameterCount} Parameter, ${compiled.addressTableCount} GAs) auf ${targetPa} geschrieben und verifiziert.`
        : `Speicher-Schreibvorgang auf ${targetPa} teilweise fehlgeschlagen — Details siehe Schrittprotokoll.`,
    };
  }
}
