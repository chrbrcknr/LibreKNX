import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { DEMO_PROJECTS } from './starterData';
import { generateHacsIntegrationZip, generateHomeAssistantKnxYaml } from './haExport';

test('generateHomeAssistantKnxYaml outputs valid light, cover, and sensor entries with matched state_address', () => {
  const yaml = generateHomeAssistantKnxYaml(DEMO_PROJECTS[0]);
  assert.ok(yaml.includes('knx:'));
  assert.ok(yaml.includes('light:'));
  assert.ok(yaml.includes('address: "1/0/1"'));
  assert.ok(yaml.includes('state_address: "1/1/1"'));
  assert.ok(yaml.includes('cover:'));
  assert.ok(yaml.includes('move_long_address: "2/0/1"'));
  assert.ok(yaml.includes('sensor:'));
  assert.ok(yaml.includes('type: temperature'));
  assert.ok(yaml.includes('type: illuminance'));
});

test('generateHacsIntegrationZip creates valid hacs.json, manifest.json, and __init__.py', async () => {
  const bytes = await generateHacsIntegrationZip(DEMO_PROJECTS[0]);
  const zip = await JSZip.loadAsync(bytes);

  const hacsText = await zip.file('hacs.json')?.async('string');
  const manifestText = await zip
    .file('custom_components/libreknx_ha/manifest.json')
    ?.async('string');
  const initPy = await zip
    .file('custom_components/libreknx_ha/__init__.py')
    ?.async('string');
  const configFlowPy = await zip
    .file('custom_components/libreknx_ha/config_flow.py')
    ?.async('string');
  const knxYaml = await zip.file('knx_generated.yaml')?.async('string');
  const licenseText = await zip.file('LICENSE')?.async('string');
  const legalText = await zip.file('LEGAL.md')?.async('string');

  assert.ok(hacsText && JSON.parse(hacsText).name === 'LibreKNX');
  assert.ok(manifestText && JSON.parse(manifestText).dependencies.includes('knx'));
  assert.ok(manifestText && JSON.parse(manifestText).config_flow === true);
  assert.ok(initPy && initPy.includes('panel_custom.async_register_panel'));
  assert.ok(initPy && initPy.includes('libreknx_ha/send_telegram'));
  assert.ok(configFlowPy && configFlowPy.includes('LibreKnxConfigFlow'));
  assert.ok(knxYaml && knxYaml.includes('knx:'));
  assert.ok(licenseText && licenseText.includes('MIT License'));
  assert.ok(legalText && legalText.includes('KNX Association'));
});
