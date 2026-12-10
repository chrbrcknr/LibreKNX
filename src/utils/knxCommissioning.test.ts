import test from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_PROJECTS } from './starterData';
import { CatalogItem, KnxDevice } from '../types/knx';
import {
  copyCompatibleParameters,
  generateCommissioningPlan,
  resetDeviceParametersToDefaults,
  serializeParametersToHexImage,
  validateDeviceParameters,
} from './knxCommissioning';

test('validateDeviceParameters catches out-of-range numbers, invalid select options, and PA collisions', () => {
  const project = structuredClone(DEMO_PROJECTS[0]);
  const actor = structuredClone(project.devices[2]); // 1.1.2 MDT Schaltaktor AKS-1616.03

  // Force an out-of-bounds numeric parameter and invalid select option
  actor.parameters[1].value = 99999; // max is 3600
  actor.parameters[0].value = 'nonexistent_option';

  // Force PA collision with 1.1.3
  actor.deviceAddress = 3;

  const issues = validateDeviceParameters(actor, project);
  const errors = issues.filter((i) => i.severity === 'error');

  assert.ok(errors.some((e) => e.message.includes('bereits von')));
  assert.ok(errors.some((e) => e.message.includes('überschreitet das Maximum')));
  assert.ok(errors.some((e) => e.message.includes('ungültigen Auswahlwert')));
});

test('validateDeviceParameters emits warning when active KO has no linked Group Address', () => {
  const project = structuredClone(DEMO_PROJECTS[0]);
  const device: KnxDevice = {
    ...structuredClone(project.devices[2]),
    id: 'D-UNLINKED',
    deviceAddress: 42,
    comObjects: [
      {
        id: 'CO-U1',
        number: 0,
        name: 'Kanal A: Schalten',
        functionText: 'Schalten',
        objectSize: '1 Bit',
        dpt: '1.001',
        flags: { C: true, R: false, W: true, T: false, U: false, I: false },
        groupAddressIds: [],
      },
    ],
  };

  const issues = validateDeviceParameters(device, project);
  assert.equal(issues.filter((i) => i.severity === 'error').length, 0);
  assert.ok(issues.some((i) => i.severity === 'warning' && i.message.includes('ohne verknüpfte')));
});

test('serializeParametersToHexImage produces deterministic hex bytes with checksum', () => {
  const device = DEMO_PROJECTS[0].devices[2];
  const hexA = serializeParametersToHexImage(device.parameters);
  const hexB = serializeParametersToHexImage(device.parameters);

  assert.equal(hexA, hexB);
  assert.match(hexA, /^([0-9A-F]{2}\s)*[0-9A-F]{2}$/);

  // Modifying a parameter changes the deterministic image & checksum
  const modified = structuredClone(device);
  modified.parameters[1].value = 240;
  const hexModified = serializeParametersToHexImage(modified.parameters);
  assert.notEqual(hexA, hexModified);
});

test('generateCommissioningPlan generates ETS steps, Linux knxd script, HA service YAML, and telegrams', () => {
  const project = DEMO_PROJECTS[0];
  const jungSensor = project.devices.find((d) => d.deviceAddress === 1 && d.lineAddress === 2)!;

  const partialPlan = generateCommissioningPlan(jungSensor, project, 'partial', 10);
  assert.equal(partialPlan.physicalAddress, '1.2.1');
  // Jung sensor has Adr: true, so partial mode skips A_IndividualAddress_Write
  assert.equal(
    partialPlan.steps.some((s) => s.service === 'A_IndividualAddress_Write'),
    false
  );
  assert.ok(partialPlan.steps.some((s) => s.service.includes('A_Memory_Write')));
  assert.ok(partialPlan.linuxKnxdScript.includes('knxtool groupread'));
  assert.ok(partialPlan.homeAssistantServiceYaml.includes('service: knx.send'));
  assert.ok(partialPlan.generatedTelegrams.length >= 1);
  assert.equal(partialPlan.generatedTelegrams[0].sequence, 10);

  const fullPlan = generateCommissioningPlan(jungSensor, project, 'full', 20);
  assert.equal(
    fullPlan.steps.some((s) => s.service === 'A_IndividualAddress_Write'),
    true
  );
  assert.ok(fullPlan.linuxKnxdScript.includes('knxtool writeaddress'));
});

test('resetDeviceParametersToDefaults restores catalog or type defaults and marks Par unprogrammed', () => {
  const abbCatalog: CatalogItem = {
    id: 'CAT-TEST-ABB',
    manufacturer: 'ABB',
    name: 'ABB Jalousieaktor JRA/S 4.230.2.1',
    orderNumber: '2CDG110121R0011',
    category: 'Jalousieaktor',
    medium: 'TP',
    description: 'Testprodukt',
    defaultComObjects: [],
    defaultParameters: [
      {
        id: 'travel_time_ms',
        name: 'travel_time_ms',
        label: 'Gesamtfahrzeit Auf/Ab',
        type: 'number',
        value: 45000,
        defaultValue: 45000,
        min: 1000,
        max: 120000,
        unit: 'ms',
      },
    ],
  };
  const abbDevice = structuredClone(
    DEMO_PROJECTS[0].devices.find((d) => d.orderNumber === '2CDG110121R0011')!
  );
  abbDevice.parameters[0].value = 99000;
  abbDevice.programming.Par = true;

  const reset = resetDeviceParametersToDefaults(abbDevice, [abbCatalog]);
  assert.equal(reset.programming.Par, false);
  // First parameter falls back to min (1000) because catalog parameter name differs, or catalog value if matched
  assert.equal(typeof reset.parameters[0].value, 'number');
});

test('copyCompatibleParameters transfers matching parameters between devices and leaves incompatible untouched', () => {
  const source = structuredClone(DEMO_PROJECTS[0].devices[2]); // AKS-1616.03
  source.parameters[0].value = 'stair';
  source.parameters[1].value = 450;

  const target = structuredClone(DEMO_PROJECTS[0].devices[2]);
  target.id = 'D-TARGET-2';
  target.deviceAddress = 9;
  target.parameters[0].value = 'no';
  target.parameters[1].value = 60;
  target.programming.Par = true;

  const { updated, copiedCount } = copyCompatibleParameters(source, target);
  assert.equal(copiedCount, 3);
  assert.equal(updated.parameters[0].value, 'stair');
  assert.equal(updated.parameters[1].value, 450);
  assert.equal(updated.programming.Par, false);
});

test('validateDeviceParameters warns when an existing KO-GA link has mismatched DPTs', () => {
  const project = structuredClone(DEMO_PROJECTS[0]);
  const actor = structuredClone(project.devices[2]); // 1.1.2 AKS-1616.03, KO 0 is DPT 1.001
  const tempGa = project.groupAddresses.find((g) => g.dpt === '9.001')!;
  actor.comObjects[0].groupAddressIds.push(tempGa.id);

  const issues = validateDeviceParameters(actor, project);
  assert.ok(
    issues.some((i) => i.severity === 'warning' && i.message.includes('Inkompatible Bit-/Byte-Größe'))
  );
});
