import test from 'node:test';
import assert from 'node:assert/strict';
import type { KnxTelegram } from '../types/knx';
import { KnxGatewayService } from '../server/knxGateway';
import { KnxDeviceProgrammer } from '../server/knxDeviceProgrammer';
import { DEFAULT_IP_INTERFACE_CONFIG } from './ipInterfaceConfig';
import { isAllowedGithubAssetUrl, validateGithubRepoSlug } from '../server/openknxGithub';

test('VirtualKnxBus responds to Bus-Recovery line scan with decoded GAs, associations, and OFM flag', async () => {
  const gateway = new KnxGatewayService();
  await gateway.connect({
    ...DEFAULT_IP_INTERFACE_CONFIG,
    mode: 'virtual',
    host: '',
    port: 3671,
  });

  const programmer = new KnxDeviceProgrammer(gateway);
  const recovered = await programmer.recoverLineDevices({
    area: 1,
    line: 1,
    startDevice: 1,
    endDevice: 4,
  });

  assert.equal(recovered.length, 4);
  const mdt = recovered.find((d) => d.physicalAddress === '1.1.1');
  assert.ok(mdt);
  assert.equal(mdt.manufacturerId, 'M-0083');
  assert.deepEqual(mdt.recoveredGroupAddresses, ['1/0/1', '1/0/2', '1/0/3']);
  assert.equal(mdt.recoveredAssociations?.length, 3);

  const openknx = recovered.find((d) => d.physicalAddress === '1.1.2');
  assert.ok(openknx);
  assert.equal(openknx.hasOpenKnxOfm, true);
  assert.deepEqual(openknx.recoveredGroupAddresses, ['1/0/1', '1/1/10']);

  const progModePas = await programmer.scanProgrammingMode(250);
  assert.ok(progModePas.includes('1.1.250'));

  await gateway.disconnect();
});

test('VirtualKnxBus answers GroupValueRead with simulated GroupValueResponse telegrams', async () => {
  const gateway = new KnxGatewayService();
  await gateway.connect({
    ...DEFAULT_IP_INTERFACE_CONFIG,
    mode: 'virtual',
    host: '',
    port: 3671,
  });

  const captured: Array<{ apci: string; destinationAddress: string; decodedValue: string }> = [];
  const onTel = (tel: KnxTelegram) => {
    captured.push({
      apci: tel.apci,
      destinationAddress: tel.destinationAddress,
      decodedValue: tel.decodedValue,
    });
  };
  gateway.on('telegram', onTel);

  await gateway.sendTelegram({
    sourceAddress: '1.1.254',
    sourceName: 'Test-Sender',
    destinationAddress: '1/0/1',
    destinationName: 'Deckenlicht',
    apci: 'GroupValueWrite',
    dpt: '1.001',
    value: '1',
  });

  await gateway.sendTelegram({
    sourceAddress: '1.1.254',
    sourceName: 'Test-Reader',
    destinationAddress: '1/0/1',
    destinationName: 'Deckenlicht',
    apci: 'GroupValueRead',
    dpt: '1.001',
    value: '',
  });

  await new Promise((r) => setTimeout(r, 80));
  gateway.off('telegram', onTel);

  assert.ok(
    captured.some((t) => t.destinationAddress === '1/0/1' && t.apci === 'GroupValueResponse')
  );
  await gateway.disconnect();
});

test('OpenKNX GitHub helper validates owner/repo slugs and HTTPS asset allowlist', () => {
  assert.deepEqual(validateGithubRepoSlug('OpenKNX', 'OAM-Presence'), {
    owner: 'OpenKNX',
    repo: 'OAM-Presence',
  });
  assert.throws(() => validateGithubRepoSlug('OpenKNX/../evil', 'OAM-Presence'));

  assert.equal(
    isAllowedGithubAssetUrl('https://github.com/OpenKNX/OAM-Presence/releases/download/v1.0/OAM.knxprod'),
    true
  );
  assert.equal(isAllowedGithubAssetUrl('http://127.0.0.1:8080/evil.knxprod'), false);
  assert.equal(isAllowedGithubAssetUrl('https://evil.example.com/OAM.knxprod'), false);
});
