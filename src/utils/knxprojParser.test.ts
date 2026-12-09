import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  buildCemiFrame,
  checkDptCompatibility,
  encodeDptValue,
  groupAddressToUint16,
  normalizeDptFromEts,
  parseGroupAddress,
  parsePhysicalAddress,
  uint16ToGroupAddress,
} from './knxDpt';
import {
  exportGroupAddressesToEsf,
  exportProjectToKnxprojBytes,
  parseKnxprojBuffer,
} from './knxprojParser';
import { DEMO_PROJECTS } from './starterData';

test('KNX 3-level group address 16-bit encoding/decoding roundtrip', () => {
  const encoded = groupAddressToUint16(3, 2, 15);
  const decoded = uint16ToGroupAddress(encoded);
  assert.equal(decoded.main, 3);
  assert.equal(decoded.middle, 2);
  assert.equal(decoded.sub, 15);
  assert.equal(decoded.address, '3/2/15');
});

test('Physical and group address validation rejects out-of-bounds values', () => {
  assert.deepEqual(parsePhysicalAddress('1.1.12'), { area: 1, line: 1, device: 12 });
  assert.equal(parsePhysicalAddress('16.1.1'), null);
  assert.equal(parsePhysicalAddress('1.1.300'), null);

  assert.deepEqual(parseGroupAddress('1/2/10'), { main: 1, middle: 2, sub: 10 });
  assert.equal(parseGroupAddress('32/0/1'), null);
  assert.equal(parseGroupAddress('1/8/1'), null);
});

test('DPT encoding produces valid KNX hex payloads and CEMI frames', () => {
  assert.deepEqual(encodeDptValue('1.001', true), { hex: '01', display: 'EIN (1)' });
  assert.deepEqual(encodeDptValue('1.001', 0), { hex: '00', display: 'AUS (0)' });
  assert.deepEqual(encodeDptValue('5.001', 100), { hex: 'FF', display: '100 %' });
  assert.equal(normalizeDptFromEts('DPST-9-1'), '9.001');

  const frame = buildCemiFrame('1.1.4', '1/0/2', 'GroupValueWrite', '01');
  assert.equal(frame, '29 00 BC E0 11 04 08 02 01 00 81');
});

test('ETS6 .knxproj export -> parse roundtrip preserves devices, GAs, spaces, and KO links', async () => {
  const source = DEMO_PROJECTS[0];
  const bytes = await exportProjectToKnxprojBytes(source);
  const { project: imported, diagnostics } = await parseKnxprojBuffer(bytes, 'SmartOffice.knxproj');

  assert.equal(imported.name, source.name);
  assert.equal(imported.areas.length, source.areas.length);
  assert.equal(imported.lines.length, source.lines.length);
  assert.equal(imported.devices.length, source.devices.length);
  assert.equal(imported.groupAddresses.length, source.groupAddresses.length);
  assert.equal(imported.spaces.length, source.spaces.length);
  assert.ok(diagnostics.linksImported >= 8);

  const actor = imported.devices.find((d) => d.deviceAddress === 2 && d.lineAddress === 1);
  assert.ok(actor);
  assert.equal(actor.comObjects[0].groupAddressIds.includes('GA-1-0-1'), true);
});

test('Parser rejects password-protected .knxproj with clear German error', async () => {
  const zip = new JSZip();
  zip.file('P-0123.zip', new Uint8Array([1, 2, 3, 4]));
  const bytes = await zip.generateAsync({ type: 'uint8array' });

  await assert.rejects(
    () => parseKnxprojBuffer(bytes, 'locked.knxproj'),
    /Passwortgeschütztes ETS-Projekt/
  );
});

test('ESF export outputs valid ETS OPC group address lines', () => {
  const esf = exportGroupAddressesToEsf(DEMO_PROJECTS[0]);
  assert.ok(esf.includes('1/0/1\tFoyer Deckenlicht Schalten'));
  assert.ok(esf.includes('DPT 9.001'));
});

test('checkDptCompatibility allows exact DPT matches and blocks mismatched sizes or subtypes', () => {
  const exact = checkDptCompatibility('1.001', '1.001', '1 Bit', '1/0/1');
  assert.equal(exact.compatible, true);

  const sizeMismatch = checkDptCompatibility('1.001', '9.001', '1 Bit', '3/0/1');
  assert.equal(sizeMismatch.compatible, false);
  assert.match(sizeMismatch.reason ?? '', /Inkompatible Bit-\/Byte-Größe/);

  const subtypeMismatch1 = checkDptCompatibility('1.001', '1.008', '1 Bit', '2/0/1');
  assert.equal(subtypeMismatch1.compatible, false);
  assert.match(subtypeMismatch1.reason ?? '', /Inkompatibler Datentyp/);

  const subtypeMismatch5 = checkDptCompatibility('5.001', '5.010', '1 Byte', '1/1/1');
  assert.equal(subtypeMismatch5.compatible, false);
  assert.match(subtypeMismatch5.reason ?? '', /5\.001.*5\.010/);
});

test('Parser resolves ETS short GA-IDs in Links (GA-12 -> P-05C3-0_GA-12), RefId CO numbers, and bundled M-*.xml definitions', async () => {
  const zip = new JSZip();
  zip.file(
    'P-05C3/project.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<KNX xmlns="http://knx.org/xml/project/21">
  <Project Id="P-05C3">
    <ProjectInformation Name="Echtes ETS Projekt" Code="ETS-5" GroupAddressStyle="ThreeLevel" />
  </Project>
</KNX>`
  );
  zip.file(
    'P-05C3/0.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<KNX xmlns="http://knx.org/xml/project/21">
  <Project Id="P-05C3">
    <Installations>
      <Installation Name="Hauptinstallation">
        <Topology>
          <Area Id="P-05C3-0_A-1" Address="1" Name="Bereich 1">
            <Line Id="P-05C3-0_L-1" Address="1" Name="Linie 1.1" MediumTypeRefId="MT-0">
              <DeviceInstance Id="P-05C3-0_DI-4" Address="4" ProductRefId="M-0083_H-BE.2DGT2-1_P-BE.2DGT2TW.2E01">
                <ComObjectInstanceRefs>
                  <ComObjectInstanceRef RefId="M-0083_A-0021-10-4D32_O-12_R-1201" Links="GA-12 GA-15" />
                </ComObjectInstanceRefs>
              </DeviceInstance>
            </Line>
          </Area>
        </Topology>
        <GroupAddresses>
          <GroupRanges>
            <GroupRange Id="P-05C3-0_GR-1" RangeStart="2048" RangeEnd="4095" Name="Beleuchtung">
              <GroupRange Id="P-05C3-0_GR-2" RangeStart="2048" RangeEnd="2303" Name="Schalten">
                <GroupAddress Id="P-05C3-0_GA-12" Address="2049" Name="Flur Deckenlicht" DatapointType="DPST-1-1" />
                <GroupAddress Id="P-05C3-0_GA-15" Address="2050" Name="Flur Deckenlicht Status" DatapointType="DPST-1-11" />
              </GroupRange>
            </GroupRange>
          </GroupRanges>
        </GroupAddresses>
      </Installation>
    </Installations>
  </Project>
</KNX>`
  );
  zip.file(
    'M-0083/M-0083_A-0021-10-4D32.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<KNX xmlns="http://knx.org/xml/project/21">
  <ManufacturerData>
    <Manufacturer RefId="M-0083">
      <ApplicationPrograms>
        <ApplicationProgram Id="M-0083_A-0021-10-4D32">
          <Static>
            <ComObjectTable>
              <ComObject Id="M-0083_A-0021-10-4D32_O-12" Number="12" Name="Taste1_Schalten" Text="Taste 1: Schalten" FunctionText="Schalten Ein/Aus" ObjectSize="1 Bit" DatapointType="DPST-1-1" ReadFlag="Disabled" WriteFlag="Enabled" CommunicationFlag="Enabled" TransmitFlag="Enabled" UpdateFlag="Enabled" />
            </ComObjectTable>
            <ComObjectRefs>
              <ComObjectRef Id="M-0083_A-0021-10-4D32_O-12_R-1201" RefId="M-0083_A-0021-10-4D32_O-12" />
            </ComObjectRefs>
          </Static>
        </ApplicationProgram>
      </ApplicationPrograms>
      <Hardware>
        <Hardware>
          <Products>
            <Product Id="M-0083_H-BE.2DGT2-1_P-BE.2DGT2TW.2E01" Text="Glastaster II Smart" OrderNumber="BE-GT2TW.01" />
          </Products>
        </Hardware>
      </Hardware>
    </Manufacturer>
  </ManufacturerData>
</KNX>`
  );

  const bytes = await zip.generateAsync({ type: 'uint8array' });
  const { project, diagnostics } = await parseKnxprojBuffer(bytes, 'real-ets.knxproj');

  assert.equal(diagnostics.groupAddressesImported, 2);
  assert.equal(diagnostics.linksImported, 2);
  assert.equal(project.devices.length, 1);

  const dev = project.devices[0];
  assert.equal(dev.name, 'Glastaster II Smart');
  assert.equal(dev.orderNumber, 'BE-GT2TW.01');
  assert.equal(dev.manufacturer, 'MDT technologies');
  assert.equal(dev.comObjects.length, 1);
  assert.equal(dev.comObjects[0].number, 12);
  assert.equal(dev.comObjects[0].name, 'Taste 1: Schalten');
  assert.deepEqual(dev.comObjects[0].groupAddressIds, ['P-05C3-0_GA-12', 'P-05C3-0_GA-15']);
  assert.equal(dev.comObjects[0].sendingGroupAddressId, 'P-05C3-0_GA-12');
});
