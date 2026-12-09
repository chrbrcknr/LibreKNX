import dgram from 'node:dgram';
import net from 'node:net';
import os from 'node:os';
import { EventEmitter } from 'node:events';
import type {
  DptCode,
  KnxIpInterfaceConfig,
  KnxIpInterfaceMode,
  KnxTelegram,
} from '../types/knx.ts';
import {
  buildCemiFrame,
  decodeDptPayload,
  encodeDptValue,
  groupAddressToUint16,
  parseGroupAddress,
  parsePhysicalAddress,
  uint16ToGroupAddress,
} from '../utils/knxDpt.ts';
import { isValidHostOrIp, isValidPort } from '../utils/ipInterfaceConfig.ts';
import { VirtualKnxBus } from './knxVirtualBus.ts';

// KNXnet/IP protocol constants
const KNXNETIP_HEADER_SIZE = 0x06;
const KNXNETIP_VERSION_10 = 0x10;
const SVC_SEARCH_REQUEST = 0x0201;
const SVC_SEARCH_RESPONSE = 0x0202;
const SVC_CONNECT_REQUEST = 0x0205;
const SVC_CONNECT_RESPONSE = 0x0206;
const SVC_CONNECTIONSTATE_REQUEST = 0x0207;
const SVC_CONNECTIONSTATE_RESPONSE = 0x0208;
const SVC_DISCONNECT_REQUEST = 0x0209;
const SVC_DISCONNECT_RESPONSE = 0x020a;
const SVC_TUNNELING_REQUEST = 0x0420;
const SVC_TUNNELING_ACK = 0x0421;
const SVC_ROUTING_INDICATION = 0x0530;

// Linux knxd / EIBD binary TCP protocol constants
const EIB_OPEN_GROUPCON = 0x0026;
const EIB_GROUP_PACKET = 0x0027;

export interface KnxGatewayStatus {
  connected: boolean;
  connecting: boolean;
  mode: KnxIpInterfaceMode;
  host: string;
  port: number;
  channelId: number | null;
  assignedPa: string | null;
  rxCount: number;
  txCount: number;
  lastError: string | null;
  lastActivityAt: string | null;
}

export interface DiscoveredGateway {
  name: string;
  host: string;
  port: number;
  physicalAddress: string;
  macAddress: string;
  supportsTunneling: boolean;
  supportsRouting: boolean;
}

export interface SendBusTelegramRequest {
  sourceAddress?: string;
  sourceName?: string;
  destinationAddress: string;
  destinationName?: string;
  apci: KnxTelegram['apci'];
  dpt?: DptCode;
  value?: string;
  rawHex?: string;
}

function isBlockedTargetHost(host: string): boolean {
  const lower = host.trim().toLowerCase();
  if (!lower) return true;
  if (lower === 'metadata.google.internal' || lower.endsWith('.internal')) return true;
  // Block link-local cloud metadata IPv4 range 169.254.0.0/16
  if (/^169\.254\.\d{1,3}\.\d{1,3}$/.test(lower)) return true;
  return false;
}

function encodePhysicalAddressUint16(pa: string): number {
  const parsed = parsePhysicalAddress(pa);
  if (!parsed) return (1 << 12) | (1 << 8) | 254;
  return ((parsed.area & 0x0f) << 12) | ((parsed.line & 0x0f) << 8) | (parsed.device & 0xff);
}

function decodePhysicalAddressUint16(val: number): string {
  const area = (val >> 12) & 0x0f;
  const line = (val >> 8) & 0x0f;
  const dev = val & 0xff;
  return `${area}.${line}.${dev}`;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  if (!clean || clean.length % 2 !== 0) return new Uint8Array(0);
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
}

/**
 * Encodes a binary KNX cEMI L_Data frame (Request or Indication) according to KNX Spec Vol 3/6/3.
 */
export function encodeCemiPacket(opts: {
  messageCode?: number;
  srcPa: string;
  dstGa: string;
  apci: KnxTelegram['apci'];
  dpt?: DptCode;
  payloadBytes: Uint8Array;
}): Buffer {
  const ga = parseGroupAddress(opts.dstGa);
  if (!ga) {
    throw new Error(`Ungültige Ziel-Gruppenadresse: ${opts.dstGa}`);
  }
  const srcUint16 = encodePhysicalAddressUint16(opts.srcPa);
  const dstUint16 = groupAddressToUint16(ga.main, ga.middle, ga.sub);

  const apciCode =
    opts.apci === 'GroupValueRead'
      ? 0x0000
      : opts.apci === 'GroupValueResponse'
      ? 0x0040
      : 0x0080;

  // DPT 1.x / 2.x / 3.x (<= 6 bits) fit inside the 6-bit APCI byte; 1+ byte DPTs (5.x, 9.x, 14.x, 16.x) follow APCI byte.
  const payload = opts.payloadBytes;
  const forceFullByte = opts.dpt ? !(opts.dpt.startsWith('1.') || opts.dpt.startsWith('3.')) : false;
  const isShortApci =
    opts.apci === 'GroupValueRead' ||
    (!forceFullByte && payload.length === 1 && payload[0] <= 0x3f);

  const npduLen = opts.apci === 'GroupValueRead' ? 1 : isShortApci ? 1 : 1 + payload.length;
  const totalLen = 10 + (opts.apci === 'GroupValueRead' ? 1 : isShortApci ? 1 : 1 + payload.length);
  const buf = Buffer.alloc(totalLen);

  buf[0] = opts.messageCode ?? 0x11; // L_Data.req
  buf[1] = 0x00; // AddIL = 0
  buf[2] = 0xbc; // Ctrl1: standard frame, no repeat, normal priority
  buf[3] = 0xe0; // Ctrl2: group address destination (bit7=1), hop count 6
  buf.writeUInt16BE(srcUint16, 4);
  buf.writeUInt16BE(dstUint16, 6);
  buf[8] = npduLen;

  const tpciHi = (apciCode >> 8) & 0x03;
  const apciLo = apciCode & 0xc0;

  if (opts.apci === 'GroupValueRead') {
    buf[9] = tpciHi;
    buf[10] = apciLo;
  } else if (isShortApci) {
    buf[9] = tpciHi;
    buf[10] = apciLo | (payload[0] & 0x3f);
  } else {
    buf[9] = tpciHi;
    buf[10] = apciLo;
    Buffer.from(payload).copy(buf, 11);
  }

  return buf;
}

/**
 * Decodes a binary KNX cEMI L_Data frame into structured fields.
 */
export function decodeCemiPacket(buf: Buffer): {
  service: KnxTelegram['service'];
  sourceAddress: string;
  destinationAddress: string;
  apci: KnxTelegram['apci'];
  rawHex: string;
  isGroupAddress: boolean;
} | null {
  if (buf.length < 11) return null;
  const msgCode = buf[0];
  const addIl = buf[1];
  const base = 2 + addIl;
  if (buf.length < base + 9) return null;

  const ctrl2 = buf[base + 1];
  const isGroupAddress = (ctrl2 & 0x80) !== 0;
  const srcUint16 = buf.readUInt16BE(base + 2);
  const dstUint16 = buf.readUInt16BE(base + 4);
  const npduLen = buf[base + 6];
  const tpci = buf[base + 7];
  const apciByte = buf[base + 8];

  const apciVal = ((tpci & 0x03) << 8) | (apciByte & 0xc0);
  let apci: KnxTelegram['apci'] = 'GroupValueWrite';
  if (apciVal === 0x0000) apci = 'GroupValueRead';
  else if (apciVal === 0x0040) apci = 'GroupValueResponse';

  let payloadBytes: Uint8Array;
  if (apci === 'GroupValueRead') {
    payloadBytes = new Uint8Array(0);
  } else if (npduLen <= 1) {
    payloadBytes = new Uint8Array([apciByte & 0x3f]);
  } else {
    const extraCount = Math.min(npduLen - 1, buf.length - (base + 9));
    payloadBytes = buf.subarray(base + 9, base + 9 + Math.max(0, extraCount));
  }

  const service: KnxTelegram['service'] =
    msgCode === 0x2e ? 'L_Data.con' : msgCode === 0x11 ? 'L_Data.req' : 'L_Data.ind';

  const dstGa = uint16ToGroupAddress(dstUint16);
  return {
    service,
    sourceAddress: decodePhysicalAddressUint16(srcUint16),
    destinationAddress: isGroupAddress ? dstGa.address : decodePhysicalAddressUint16(dstUint16),
    apci,
    rawHex: bytesToHex(payloadBytes),
    isGroupAddress,
  };
}

function wrapKnxnetIp(serviceType: number, body: Buffer): Buffer {
  const totalLen = KNXNETIP_HEADER_SIZE + body.length;
  const pkt = Buffer.alloc(totalLen);
  pkt[0] = KNXNETIP_HEADER_SIZE;
  pkt[1] = KNXNETIP_VERSION_10;
  pkt.writeUInt16BE(serviceType, 2);
  pkt.writeUInt16BE(totalLen, 4);
  body.copy(pkt, KNXNETIP_HEADER_SIZE);
  return pkt;
}

function buildHpai(ip: string, port: number): Buffer {
  const buf = Buffer.alloc(8);
  buf[0] = 0x08; // structure length
  buf[1] = 0x01; // IPV4_UDP
  const parts = ip.split('.').map(Number);
  if (parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
    buf[2] = parts[0];
    buf[3] = parts[1];
    buf[4] = parts[2];
    buf[5] = parts[3];
  }
  buf.writeUInt16BE(port & 0xffff, 6);
  return buf;
}

function pickLocalIpv4(): string {
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    if (!list) continue;
    for (const addr of list) {
      if (addr.family === 'IPv4' && !addr.internal) {
        return addr.address;
      }
    }
  }
  return '0.0.0.0';
}

export class KnxGatewayService extends EventEmitter {
  private udpSocket: dgram.Socket | null = null;
  private tcpSocket: net.Socket | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private status: KnxGatewayStatus = {
    connected: false,
    connecting: false,
    mode: 'simulator',
    host: '192.168.1.50',
    port: 3671,
    channelId: null,
    assignedPa: null,
    rxCount: 0,
    txCount: 0,
    lastError: null,
    lastActivityAt: null,
  };
  private seqCounter = 0;
  private sequenceLog = 1;
  private tcpBuffer = Buffer.alloc(0);
  private dptLookup = new Map<string, { name: string; dpt: DptCode }>();
  public readonly virtualBus = new VirtualKnxBus();

  getStatus(): KnxGatewayStatus {
    return { ...this.status };
  }

  updateGroupAddressDirectory(entries: Array<{ address: string; name: string; dpt: DptCode }>): void {
    this.dptLookup.clear();
    for (const e of entries) {
      this.dptLookup.set(e.address, { name: e.name, dpt: e.dpt });
    }
  }

  private emitStatus(): void {
    this.emit('status', this.getStatus());
  }

  async discover(timeoutMs = 1500): Promise<DiscoveredGateway[]> {
    return new Promise((resolve) => {
      const results = new Map<string, DiscoveredGateway>();
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      const timer = setTimeout(() => {
        try {
          sock.close();
        } catch {
          // ignore
        }
        resolve(Array.from(results.values()));
      }, timeoutMs);

      sock.on('error', () => {
        clearTimeout(timer);
        try {
          sock.close();
        } catch {
          // ignore
        }
        resolve(Array.from(results.values()));
      });

      sock.on('message', (msg, rinfo) => {
        if (msg.length < 16 || msg[0] !== 0x06 || msg[1] !== 0x10) return;
        const svc = msg.readUInt16BE(2);
        if (svc !== SVC_SEARCH_RESPONSE) return;

        let name = `KNXnet/IP (${rinfo.address})`;
        let pa = '1.1.0';
        let mac = '';
        let supportsTunneling = false;
        let supportsRouting = false;

        // Parse DIBs starting after control endpoint HPAI (offset 6 + 8 = 14)
        let offset = 14;
        while (offset + 2 <= msg.length) {
          const dibLen = msg[offset];
          if (dibLen < 2 || offset + dibLen > msg.length) break;
          const dibType = msg[offset + 1];
          if (dibType === 0x01 && dibLen >= 54) {
            // Device Information DIB
            pa = decodePhysicalAddressUint16(msg.readUInt16BE(offset + 4));
            mac = Array.from(msg.subarray(offset + 18, offset + 24))
              .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
              .join(':');
            const rawName = msg
              .subarray(offset + 24, offset + 54)
              .toString('utf8')
              .replace(/\0+$/g, '')
              .trim();
            if (rawName) name = rawName;
          } else if (dibType === 0x02) {
            // Supported Service Families DIB
            for (let i = offset + 2; i + 1 < offset + dibLen; i += 2) {
              if (msg[i] === 0x04) supportsTunneling = true;
              if (msg[i] === 0x05) supportsRouting = true;
            }
          }
          offset += dibLen;
        }

        const key = `${rinfo.address}:${rinfo.port}`;
        results.set(key, {
          name,
          host: rinfo.address,
          port: rinfo.port || 3671,
          physicalAddress: pa,
          macAddress: mac,
          supportsTunneling,
          supportsRouting,
        });
      });

      sock.bind(0, () => {
        const addr = sock.address();
        const hpai = buildHpai(pickLocalIpv4(), addr.port);
        const searchPkt = wrapKnxnetIp(SVC_SEARCH_REQUEST, hpai);
        try {
          sock.send(searchPkt, 3671, '224.0.23.12');
        } catch {
          // ignore send errors in restricted networks
        }
      });
    });
  }

  async connect(config: KnxIpInterfaceConfig): Promise<KnxGatewayStatus> {
    await this.disconnect();

    if (config.mode === 'virtual') {
      this.status = {
        ...this.status,
        connected: true,
        connecting: false,
        mode: 'virtual',
        host: 'virtual-bus',
        port: 3671,
        channelId: 1,
        assignedPa: config.localPhysicalAddress || '1.1.254',
        lastError: null,
        lastActivityAt: new Date().toISOString(),
      };
      this.emitStatus();
      return this.getStatus();
    }

    if (config.mode === 'simulator') {
      this.status = {
        ...this.status,
        connected: false,
        connecting: false,
        mode: 'simulator',
        host: config.host,
        port: config.port,
        channelId: null,
        assignedPa: config.localPhysicalAddress,
        lastError: null,
      };
      this.emitStatus();
      return this.getStatus();
    }

    if (!isValidHostOrIp(config.host) || isBlockedTargetHost(config.host)) {
      throw new Error('Ungültige oder gesperrte Zieladresse für das KNX-Interface.');
    }
    if (!isValidPort(config.port)) {
      throw new Error('Ungültiger Port (erlaubt: 1..65535).');
    }

    this.status = {
      ...this.status,
      connected: false,
      connecting: true,
      mode: config.mode,
      host: config.host.trim(),
      port: config.port,
      channelId: null,
      assignedPa: null,
      lastError: null,
    };
    this.emitStatus();

    if (config.mode === 'knxd') {
      return this.connectKnxd(config.host.trim(), config.port, config.localPhysicalAddress);
    }
    if (config.mode === 'routing') {
      return this.connectRouting(config.host.trim() || '224.0.23.12', config.port);
    }
    return this.connectTunneling(config.host.trim(), config.port);
  }

  private connectTunneling(host: string, port: number): Promise<KnxGatewayStatus> {
    return new Promise((resolve, reject) => {
      const sock = dgram.createSocket('udp4');
      this.udpSocket = sock;
      this.seqCounter = 0;
      let settled = false;

      const connectTimeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.status.connecting = false;
          this.status.connected = false;
          this.status.lastError = `Zeitüberschreitung beim Verbinden mit KNXnet/IP Gateway ${host}:${port}`;
          this.emitStatus();
          void this.disconnect();
          reject(new Error(this.status.lastError));
        }
      }, 4000);

      sock.on('error', (err) => {
        this.status.lastError = err.message;
        this.status.connected = false;
        this.status.connecting = false;
        this.emitStatus();
        if (!settled) {
          settled = true;
          clearTimeout(connectTimeout);
          reject(err);
        }
      });

      sock.on('message', (msg) => {
        if (msg.length < 6 || msg[0] !== 0x06 || msg[1] !== 0x10) return;
        const svc = msg.readUInt16BE(2);

        if (svc === SVC_CONNECT_RESPONSE && msg.length >= 8) {
          clearTimeout(connectTimeout);
          const channelId = msg[6];
          const statusCode = msg[7];
          if (statusCode !== 0x00) {
            const errMsg = `KNXnet/IP CONNECT abgelehnt (Status 0x${statusCode.toString(16)})`;
            this.status.connecting = false;
            this.status.connected = false;
            this.status.lastError = errMsg;
            this.emitStatus();
            if (!settled) {
              settled = true;
              reject(new Error(errMsg));
            }
            return;
          }

          // CRD starts at offset 16 (4 bytes: 0x04, 0x04, PA_hi, PA_lo)
          const assignedPa =
            msg.length >= 20 ? decodePhysicalAddressUint16(msg.readUInt16BE(18)) : null;

          this.status.connected = true;
          this.status.connecting = false;
          this.status.channelId = channelId;
          this.status.assignedPa = assignedPa;
          this.status.lastError = null;
          this.status.lastActivityAt = new Date().toISOString();
          this.emitStatus();

          // Heartbeat every 45s
          this.heartbeatTimer = setInterval(() => {
            if (!this.udpSocket || this.status.channelId === null) return;
            const addr = this.udpSocket.address();
            const hbBody = Buffer.alloc(10);
            hbBody[0] = this.status.channelId;
            hbBody[1] = 0x00;
            buildHpai(pickLocalIpv4(), addr.port).copy(hbBody, 2);
            const hbPkt = wrapKnxnetIp(SVC_CONNECTIONSTATE_REQUEST, hbBody);
            this.udpSocket.send(hbPkt, port, host);
          }, 45000);

          if (!settled) {
            settled = true;
            resolve(this.getStatus());
          }
          return;
        }

        if (svc === SVC_TUNNELING_REQUEST && msg.length >= 10) {
          const channelId = msg[7];
          const seq = msg[8];
          const ackBody = Buffer.from([0x04, channelId, seq, 0x00]);
          sock.send(wrapKnxnetIp(SVC_TUNNELING_ACK, ackBody), port, host);

          const cemi = msg.subarray(10);
          this.handleIncomingCemi(cemi);
          return;
        }

        if (svc === SVC_DISCONNECT_REQUEST) {
          const channelId = msg[6] ?? 0;
          sock.send(wrapKnxnetIp(SVC_DISCONNECT_RESPONSE, Buffer.from([channelId, 0x00])), port, host);
          void this.disconnect();
        }
      });

      sock.bind(0, () => {
        const addr = sock.address();
        const localIp = pickLocalIpv4();
        const body = Buffer.alloc(20);
        buildHpai(localIp, addr.port).copy(body, 0); // Control endpoint
        buildHpai(localIp, addr.port).copy(body, 8); // Data endpoint
        // CRI: TUNNEL_CONNECTION (0x04), TUNNEL_LINKLAYER (0x02)
        body[16] = 0x04;
        body[17] = 0x04;
        body[18] = 0x02;
        body[19] = 0x00;

        sock.send(wrapKnxnetIp(SVC_CONNECT_REQUEST, body), port, host);
      });
    });
  }

  private connectRouting(multicastIp: string, port: number): Promise<KnxGatewayStatus> {
    return new Promise((resolve, reject) => {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      this.udpSocket = sock;

      sock.on('error', (err) => {
        this.status.lastError = err.message;
        this.status.connected = false;
        this.status.connecting = false;
        this.emitStatus();
        reject(err);
      });

      sock.on('message', (msg) => {
        if (msg.length < 6 || msg[0] !== 0x06 || msg[1] !== 0x10) return;
        const svc = msg.readUInt16BE(2);
        if (svc === SVC_ROUTING_INDICATION) {
          this.handleIncomingCemi(msg.subarray(6));
        }
      });

      sock.bind(port, () => {
        try {
          sock.addMembership(multicastIp);
        } catch {
          // Some environments restrict multicast membership; outgoing still works
        }
        this.status.connected = true;
        this.status.connecting = false;
        this.status.lastActivityAt = new Date().toISOString();
        this.emitStatus();
        resolve(this.getStatus());
      });
    });
  }

  private connectKnxd(host: string, port: number, localPa: string): Promise<KnxGatewayStatus> {
    return new Promise((resolve, reject) => {
      const socket = net.createConnection({ host, port });
      this.tcpSocket = socket;
      this.tcpBuffer = Buffer.alloc(0);
      let settled = false;

      socket.setTimeout(4000, () => {
        if (!settled) {
          settled = true;
          const msg = `Zeitüberschreitung zu knxd (${host}:${port})`;
          this.status.connecting = false;
          this.status.connected = false;
          this.status.lastError = msg;
          this.emitStatus();
          socket.destroy();
          reject(new Error(msg));
        }
      });

      socket.on('connect', () => {
        socket.setTimeout(0);
        // Send EIB_OPEN_GROUPCON (len=5, type=0x0026, writeOnly=0x00, 0x00, 0x00)
        const openReq = Buffer.from([0x00, 0x05, (EIB_OPEN_GROUPCON >> 8) & 0xff, EIB_OPEN_GROUPCON & 0xff, 0x00, 0x00, 0x00]);
        socket.write(openReq);
      });

      socket.on('data', (chunk) => {
        this.tcpBuffer = Buffer.concat([this.tcpBuffer, chunk]);
        while (this.tcpBuffer.length >= 2) {
          const frameLen = this.tcpBuffer.readUInt16BE(0);
          if (this.tcpBuffer.length < 2 + frameLen) break;
          const frame = this.tcpBuffer.subarray(2, 2 + frameLen);
          this.tcpBuffer = this.tcpBuffer.subarray(2 + frameLen);

          if (frame.length < 2) continue;
          const msgType = frame.readUInt16BE(0);
          if (msgType === EIB_OPEN_GROUPCON) {
            this.status.connected = true;
            this.status.connecting = false;
            this.status.assignedPa = localPa;
            this.status.lastError = null;
            this.status.lastActivityAt = new Date().toISOString();
            this.emitStatus();
            if (!settled) {
              settled = true;
              resolve(this.getStatus());
            }
          } else if (msgType === EIB_GROUP_PACKET && frame.length >= 8) {
            // [0..1]=0x0027, [2..3]=srcPA, [4..5]=dstGA, [6..]=TPDU (tpci, apci+data...)
            const srcPa = decodePhysicalAddressUint16(frame.readUInt16BE(2));
            const dstGa = uint16ToGroupAddress(frame.readUInt16BE(4)).address;
            const tpdu = frame.subarray(6);
            if (tpdu.length >= 2) {
              const apciVal = ((tpdu[0] & 0x03) << 8) | (tpdu[1] & 0xc0);
              const apci: KnxTelegram['apci'] =
                apciVal === 0x0000
                  ? 'GroupValueRead'
                  : apciVal === 0x0040
                  ? 'GroupValueResponse'
                  : 'GroupValueWrite';
              const payload =
                apci === 'GroupValueRead'
                  ? new Uint8Array(0)
                  : tpdu.length === 2
                  ? new Uint8Array([tpdu[1] & 0x3f])
                  : tpdu.subarray(2);
              this.emitDecodedTelegram({
                service: 'L_Data.ind',
                sourceAddress: srcPa,
                destinationAddress: dstGa,
                apci,
                rawHex: bytesToHex(payload),
              });
            }
          }
        }
      });

      socket.on('error', (err) => {
        this.status.connected = false;
        this.status.connecting = false;
        this.status.lastError = err.message;
        this.emitStatus();
        if (!settled) {
          settled = true;
          reject(err);
        }
      });

      socket.on('close', () => {
        if (this.tcpSocket === socket) {
          this.status.connected = false;
          this.status.connecting = false;
          this.emitStatus();
        }
      });
    });
  }

  async disconnect(): Promise<KnxGatewayStatus> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    if (this.udpSocket) {
      const sock = this.udpSocket;
      if (this.status.connected && this.status.mode === 'tunneling' && this.status.channelId !== null) {
        try {
          const addr = sock.address();
          const body = Buffer.alloc(10);
          body[0] = this.status.channelId;
          body[1] = 0x00;
          buildHpai(pickLocalIpv4(), addr.port).copy(body, 2);
          sock.send(wrapKnxnetIp(SVC_DISCONNECT_REQUEST, body), this.status.port, this.status.host);
        } catch {
          // ignore
        }
      }
      this.udpSocket = null;
      try {
        sock.close();
      } catch {
        // ignore
      }
    }

    if (this.tcpSocket) {
      const sock = this.tcpSocket;
      this.tcpSocket = null;
      try {
        sock.destroy();
      } catch {
        // ignore
      }
    }

    this.status.connected = false;
    this.status.connecting = false;
    this.status.channelId = null;
    this.emitStatus();
    return this.getStatus();
  }

  async sendTelegram(req: SendBusTelegramRequest): Promise<{ transmitted: boolean; telegram: KnxTelegram }> {
    const dpt: DptCode = req.dpt ?? this.dptLookup.get(req.destinationAddress)?.dpt ?? '1.001';
    const srcPa = req.sourceAddress || this.status.assignedPa || '1.1.254';
    const dstGa = req.destinationAddress;

    let encodedHex = req.rawHex?.trim() || '';
    let decodedDisplay = 'Leseanforderung (Read)';
    if (req.apci !== 'GroupValueRead') {
      if (req.value !== undefined) {
        const enc = encodeDptValue(dpt, req.value);
        encodedHex = enc.hex;
        decodedDisplay = enc.display;
      } else if (encodedHex) {
        decodedDisplay = decodeDptPayload(dpt, hexToBytes(encodedHex));
      } else {
        const enc = encodeDptValue(dpt, '1');
        encodedHex = enc.hex;
        decodedDisplay = enc.display;
      }
    } else {
      encodedHex = '';
    }

    const payloadBytes = hexToBytes(encodedHex);
    let transmitted = false;

    if (this.status.connected) {
      if (this.status.mode === 'tunneling' && this.udpSocket && this.status.channelId !== null) {
        const cemi = encodeCemiPacket({
          messageCode: 0x11,
          srcPa,
          dstGa,
          apci: req.apci,
          dpt,
          payloadBytes,
        });
        const hdr = Buffer.from([0x04, this.status.channelId, this.seqCounter & 0xff, 0x00]);
        this.seqCounter = (this.seqCounter + 1) & 0xff;
        const pkt = wrapKnxnetIp(SVC_TUNNELING_REQUEST, Buffer.concat([hdr, cemi]));
        this.udpSocket.send(pkt, this.status.port, this.status.host);
        transmitted = true;
      } else if (this.status.mode === 'routing' && this.udpSocket) {
        const cemi = encodeCemiPacket({
          messageCode: 0x29,
          srcPa,
          dstGa,
          apci: req.apci,
          dpt,
          payloadBytes,
        });
        const pkt = wrapKnxnetIp(SVC_ROUTING_INDICATION, cemi);
        this.udpSocket.send(pkt, this.status.port, this.status.host);
        transmitted = true;
      } else if (this.status.mode === 'knxd' && this.tcpSocket) {
        const parsedGa = parseGroupAddress(dstGa);
        if (!parsedGa) throw new Error(`Ungültige Gruppenadresse: ${dstGa}`);
        const gaUint16 = groupAddressToUint16(parsedGa.main, parsedGa.middle, parsedGa.sub);
        const apciCode =
          req.apci === 'GroupValueRead' ? 0x00 : req.apci === 'GroupValueResponse' ? 0x40 : 0x80;
        const forceFullByte = !(dpt.startsWith('1.') || dpt.startsWith('3.'));
        const isShort =
          req.apci === 'GroupValueRead' ||
          (!forceFullByte && payloadBytes.length === 1 && payloadBytes[0] <= 0x3f);
        const tpdu =
          req.apci === 'GroupValueRead'
            ? Buffer.from([0x00, 0x00])
            : isShort
            ? Buffer.from([0x00, apciCode | (payloadBytes[0] & 0x3f)])
            : Buffer.concat([Buffer.from([0x00, apciCode]), Buffer.from(payloadBytes)]);

        const body = Buffer.alloc(4 + tpdu.length);
        body.writeUInt16BE(EIB_GROUP_PACKET, 0);
        body.writeUInt16BE(gaUint16, 2);
        tpdu.copy(body, 4);
        const lenHdr = Buffer.alloc(2);
        lenHdr.writeUInt16BE(body.length, 0);
        this.tcpSocket.write(Buffer.concat([lenHdr, body]));
        transmitted = true;
      } else if (this.status.mode === 'virtual') {
        transmitted = true;
      }
    }

    if (transmitted) {
      this.status.txCount += 1;
      this.status.lastActivityAt = new Date().toISOString();
      this.emitStatus();
    }

    const now = new Date();
    const ts = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(
      2,
      '0'
    )}:${String(now.getSeconds()).padStart(2, '0')}.${String(now.getMilliseconds()).padStart(
      3,
      '0'
    )}`;

    const gaMeta = this.dptLookup.get(dstGa);
    const telegram: KnxTelegram = {
      id: `TEL-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: ts,
      sequence: this.sequenceLog++,
      service: transmitted ? 'L_Data.req' : 'L_Data.ind',
      priority: 'Low',
      sourceAddress: srcPa,
      sourceName: req.sourceName || 'LibreKNX Server',
      destinationAddress: dstGa,
      destinationName: req.destinationName || gaMeta?.name || `GA ${dstGa}`,
      apci: req.apci,
      dpt,
      rawHex: encodedHex || '—',
      decodedValue: decodedDisplay,
      cemiFrame: buildCemiFrame(srcPa, dstGa, req.apci, encodedHex),
    };

    if (transmitted) {
      this.emit('telegram', telegram);
      if (this.status.mode === 'virtual') {
        const reply = this.virtualBus.handleGroupTelegram({
          destinationAddress: dstGa,
          apci: req.apci,
          dpt,
          rawHex: encodedHex,
        });
        if (reply) {
          setTimeout(() => {
            if (this.status.connected && this.status.mode === 'virtual') {
              this.emitDecodedTelegram({
                service: 'L_Data.ind',
                sourceAddress: reply.responderPa,
                destinationAddress: dstGa,
                apci: 'GroupValueResponse',
                rawHex: reply.rawHex,
              });
            }
          }, 35);
        }
      }
    }
    return { transmitted, telegram };
  }

  /**
   * Sends a raw KNX cEMI L_Data.req frame over an active KNXnet/IP Tunneling, Routing, or Virtual Rest-Bus connection.
   * Used by KnxDeviceProgrammer for point-to-point Device Management (TPCI + APCI).
   */
  sendRawCemi(cemi: Buffer): boolean {
    if (!this.status.connected) {
      return false;
    }
    if (this.status.mode === 'virtual') {
      this.status.txCount += 1;
      this.status.lastActivityAt = new Date().toISOString();
      this.emitStatus();
      const responses = this.virtualBus.handleOutgoingCemi(cemi);
      for (const resp of responses) {
        setTimeout(() => {
          this.status.rxCount += 1;
          this.status.lastActivityAt = new Date().toISOString();
          this.emit('cemi', resp);
        }, 8);
      }
      return true;
    }
    if (!this.udpSocket) {
      return false;
    }
    if (this.status.mode === 'tunneling' && this.status.channelId !== null) {
      const hdr = Buffer.from([0x04, this.status.channelId, this.seqCounter & 0xff, 0x00]);
      this.seqCounter = (this.seqCounter + 1) & 0xff;
      const pkt = wrapKnxnetIp(SVC_TUNNELING_REQUEST, Buffer.concat([hdr, cemi]));
      this.udpSocket.send(pkt, this.status.port, this.status.host);
      this.status.txCount += 1;
      this.status.lastActivityAt = new Date().toISOString();
      this.emitStatus();
      return true;
    }
    if (this.status.mode === 'routing') {
      const pkt = wrapKnxnetIp(SVC_ROUTING_INDICATION, cemi);
      this.udpSocket.send(pkt, this.status.port, this.status.host);
      this.status.txCount += 1;
      this.status.lastActivityAt = new Date().toISOString();
      this.emitStatus();
      return true;
    }
    return false;
  }

  private handleIncomingCemi(cemi: Buffer): void {
    this.emit('cemi', cemi);
    const decoded = decodeCemiPacket(cemi);
    if (!decoded || !decoded.isGroupAddress) return;
    this.emitDecodedTelegram(decoded);
  }

  private emitDecodedTelegram(decoded: {
    service: KnxTelegram['service'];
    sourceAddress: string;
    destinationAddress: string;
    apci: KnxTelegram['apci'];
    rawHex: string;
  }): void {
    this.status.rxCount += 1;
    this.status.lastActivityAt = new Date().toISOString();
    this.emitStatus();

    const gaMeta = this.dptLookup.get(decoded.destinationAddress);
    const dpt: DptCode = gaMeta?.dpt ?? '1.001';
    const decodedValue =
      decoded.apci === 'GroupValueRead'
        ? 'Leseanforderung (Read)'
        : decodeDptPayload(dpt, hexToBytes(decoded.rawHex));

    const now = new Date();
    const ts = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(
      2,
      '0'
    )}:${String(now.getSeconds()).padStart(2, '0')}.${String(now.getMilliseconds()).padStart(
      3,
      '0'
    )}`;

    const telegram: KnxTelegram = {
      id: `TEL-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: ts,
      sequence: this.sequenceLog++,
      service: decoded.service,
      priority: 'Low',
      sourceAddress: decoded.sourceAddress,
      sourceName: `PA ${decoded.sourceAddress}`,
      destinationAddress: decoded.destinationAddress,
      destinationName: gaMeta?.name || `GA ${decoded.destinationAddress}`,
      apci: decoded.apci,
      dpt,
      rawHex: decoded.rawHex || '—',
      decodedValue,
      cemiFrame: buildCemiFrame(
        decoded.sourceAddress,
        decoded.destinationAddress,
        decoded.apci,
        decoded.rawHex.replace(/\s+/g, '')
      ),
    };

    this.emit('telegram', telegram);
  }
}
