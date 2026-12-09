import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_IP_INTERFACE_CONFIG,
  STORAGE_KEY_IP_INTERFACE,
  buildKnxdDaemonCommand,
  deriveKnxdUrl,
  formatInterfaceSummary,
  loadIpInterfaceConfig,
  normalizeIpInterfaceConfig,
  saveIpInterfaceConfig,
  validateIpInterfaceConfig,
} from './ipInterfaceConfig';
import { KnxIpInterfaceConfig } from '../types/knx';

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

test('loadIpInterfaceConfig returns defaults on empty or corrupt JSON and roundtrips saved config', () => {
  const storage = new MemoryStorage();
  assert.deepEqual(loadIpInterfaceConfig(storage), DEFAULT_IP_INTERFACE_CONFIG);

  storage.setItem(STORAGE_KEY_IP_INTERFACE, '{corrupt');
  assert.deepEqual(loadIpInterfaceConfig(storage), DEFAULT_IP_INTERFACE_CONFIG);

  const custom: KnxIpInterfaceConfig = {
    mode: 'tunneling',
    label: 'MDT SCN-IP000.03',
    host: '192.168.178.42',
    port: 3671,
    localPhysicalAddress: '1.1.250',
    tunnelClientRange: '1.1.210:4',
    knxdUrl: 'ipt:192.168.178.42:3671',
    bridgeWsUrl: 'ws://localhost:8080',
    updatedAt: '2026-11-22T10:00:00.000Z',
  };

  saveIpInterfaceConfig(custom, storage);
  const loaded = loadIpInterfaceConfig(storage);
  assert.equal(loaded.host, '192.168.178.42');
  assert.equal(loaded.localPhysicalAddress, '1.1.250');
  assert.equal(loaded.bridgeWsUrl, 'ws://localhost:8080');
});

test('validateIpInterfaceConfig catches invalid host, port, physical address, and bridge URL', () => {
  const bad: KnxIpInterfaceConfig = {
    ...DEFAULT_IP_INTERFACE_CONFIG,
    host: '999.1.1.1',
    port: 70000,
    localPhysicalAddress: '99.1.1',
    tunnelClientRange: 'bad-range',
    bridgeWsUrl: 'ftp://invalid-scheme',
  };

  const errors = validateIpInterfaceConfig(bad, 'de');
  assert.ok(errors.host);
  assert.ok(errors.port);
  assert.ok(errors.localPhysicalAddress);
  assert.ok(errors.tunnelClientRange);
  assert.ok(errors.bridgeWsUrl);

  const valid = validateIpInterfaceConfig(DEFAULT_IP_INTERFACE_CONFIG, 'de');
  assert.deepEqual(valid, {});
});

test('buildKnxdDaemonCommand, deriveKnxdUrl, and formatInterfaceSummary reflect configured mode and IP', () => {
  const tunneling = normalizeIpInterfaceConfig({
    ...DEFAULT_IP_INTERFACE_CONFIG,
    mode: 'tunneling',
    host: '10.0.10.25',
    port: 3671,
    localPhysicalAddress: '1.2.254',
    tunnelClientRange: '1.2.200:5',
    knxdUrl: '',
  });

  assert.equal(
    buildKnxdDaemonCommand(tunneling),
    'knxd -e 1.2.254 -E 1.2.200:5 -D -T -R -S -b ipt:10.0.10.25:3671'
  );
  assert.equal(deriveKnxdUrl(tunneling), 'ipt:10.0.10.25:3671');
  assert.equal(formatInterfaceSummary(tunneling, 'de'), 'KNXnet/IP Tunnel · 10.0.10.25:3671');

  const routing = normalizeIpInterfaceConfig({
    ...DEFAULT_IP_INTERFACE_CONFIG,
    mode: 'routing',
    host: '224.0.23.12',
    port: 3671,
  });
  assert.match(buildKnxdDaemonCommand(routing), /-b iptn:224\.0\.23\.12:3671/);
  assert.equal(formatInterfaceSummary(routing, 'en'), 'KNXnet/IP Routing · 224.0.23.12:3671');
});

test('virtual Rest-Bus mode validates cleanly and formats summary', () => {
  const virtualCfg = normalizeIpInterfaceConfig({
    ...DEFAULT_IP_INTERFACE_CONFIG,
    mode: 'virtual',
    host: '',
    port: 3671,
  });
  assert.equal(virtualCfg.mode, 'virtual');
  assert.deepEqual(validateIpInterfaceConfig(virtualCfg, 'de'), {});
  assert.equal(formatInterfaceSummary(virtualCfg, 'de'), 'Virtueller Test-Bus (PA 1.1.254)');
  assert.equal(formatInterfaceSummary(virtualCfg, 'en'), 'Virtual Rest-Bus (PA 1.1.254)');
  assert.equal(deriveKnxdUrl(virtualCfg), 'ip:localhost');
});

