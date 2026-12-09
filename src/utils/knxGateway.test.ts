import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { decodeCemiPacket, encodeCemiPacket, hexToBytes, bytesToHex } from '../server/knxGateway.ts';
import { ServerJsonStorage } from '../server/storage.ts';
import { decodeDptPayload, encodeDptValue } from './knxDpt.ts';

test('cEMI encode/decode handles short 6-bit APCI for DPT 1.001 GroupValueWrite', () => {
  const encodedOn = encodeDptValue('1.001', '1');
  const pkt = encodeCemiPacket({
    srcPa: '1.1.254',
    dstGa: '1/1/10',
    apci: 'GroupValueWrite',
    dpt: '1.001',
    payloadBytes: hexToBytes(encodedOn.hex),
  });

  // 10 header bytes + 1 APCI byte = 11 bytes total for short APCI
  assert.equal(pkt.length, 11);
  const decoded = decodeCemiPacket(pkt);
  assert.ok(decoded);
  assert.equal(decoded.sourceAddress, '1.1.254');
  assert.equal(decoded.destinationAddress, '1/1/10');
  assert.equal(decoded.apci, 'GroupValueWrite');
  assert.equal(decoded.rawHex, '01');
  assert.equal(decodeDptPayload('1.001', hexToBytes(decoded.rawHex)), 'EIN (1)');
});

test('cEMI encode/decode preserves full byte for DPT 5.001 percentage <= 0x3F', () => {
  // 10% -> byte 26 (0x1A <= 0x3F), must still be encoded as multi-byte APCI for DPT 5.001
  const encoded = encodeDptValue('5.001', '10');
  const pkt = encodeCemiPacket({
    srcPa: '1.1.2',
    dstGa: '1/2/2',
    apci: 'GroupValueWrite',
    dpt: '5.001',
    payloadBytes: hexToBytes(encoded.hex),
  });

  assert.equal(pkt.length, 12);
  const decoded = decodeCemiPacket(pkt);
  assert.ok(decoded);
  assert.equal(decoded.rawHex, encoded.hex);
  assert.equal(decodeDptPayload('5.001', hexToBytes(decoded.rawHex)), '10 %');
});

test('cEMI encode/decode handles DPT 9.001 2-byte temperature float', () => {
  const encoded = encodeDptValue('9.001', '21.5');
  const pkt = encodeCemiPacket({
    messageCode: 0x29, // L_Data.ind
    srcPa: '1.1.3',
    dstGa: '2/0/1',
    apci: 'GroupValueResponse',
    dpt: '9.001',
    payloadBytes: hexToBytes(encoded.hex),
  });

  assert.equal(pkt.length, 13);
  const decoded = decodeCemiPacket(pkt);
  assert.ok(decoded);
  assert.equal(decoded.service, 'L_Data.ind');
  assert.equal(decoded.apci, 'GroupValueResponse');
  assert.equal(decoded.destinationAddress, '2/0/1');
  assert.equal(decodeDptPayload('9.001', hexToBytes(decoded.rawHex)), '21.5 °C');
});

test('cEMI encode/decode handles GroupValueRead without payload', () => {
  const pkt = encodeCemiPacket({
    srcPa: '1.1.254',
    dstGa: '0/0/1',
    apci: 'GroupValueRead',
    payloadBytes: new Uint8Array(0),
  });

  assert.equal(pkt.length, 11);
  const decoded = decodeCemiPacket(pkt);
  assert.ok(decoded);
  assert.equal(decoded.apci, 'GroupValueRead');
  assert.equal(decoded.rawHex, '');
  assert.equal(bytesToHex(hexToBytes('0A ff')), '0A FF');
});

test('ServerJsonStorage persists projects, catalog and IP config atomically in confined directory', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'libreknx-storage-test-'));
  try {
    const storage = new ServerJsonStorage(tmpDir);
    const initialProjects = storage.getProjects();
    assert.ok(initialProjects.length >= 1);

    const updated = [
      {
        ...initialProjects[0],
        name: 'Test Server Persistence',
      },
    ];
    storage.saveProjects(updated);

    const reloaded = new ServerJsonStorage(tmpDir).getProjects();
    assert.equal(reloaded[0].name, 'Test Server Persistence');

    const savedIp = storage.saveIpInterface({
      mode: 'knxd',
      host: '192.168.178.42',
      port: 6720,
      autoConnect: true,
    });
    assert.equal(savedIp.mode, 'knxd');
    assert.equal(savedIp.host, '192.168.178.42');
    assert.equal(storage.getIpInterface().port, 6720);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
