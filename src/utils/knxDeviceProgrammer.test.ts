import assert from 'node:assert/strict';
import test from 'node:test';
import {
  APCI_DEVICE_DESCRIPTOR_READ,
  APCI_FUNCTION_PROPERTY_COMMAND,
  APCI_FUNCTION_PROPERTY_STATE_RESPONSE,
  APCI_INDIVIDUAL_ADDR_READ,
  APCI_INDIVIDUAL_ADDR_WRITE,
  APCI_MEMORY_WRITE,
  APCI_PROPERTY_VALUE_READ,
  TPCI_ACK_BASE,
  TPCI_CONNECT,
  TPCI_DATA_BROADCAST,
  buildManagementCemiFrame,
  parseManagementCemiFrame,
} from '../server/knxDeviceProgrammer.ts';
import type { KnxProject } from '../types/knx.ts';
import {
  compileDetailedMemoryPreview,
  compileDeviceMemoryImage,
} from './knxMemoryImage.ts';
import {
  createSampleOpenKnxSensorBytes,
  parseKnxprodBuffer,
  parseKnxprodXmlFiles,
} from './knxprodParser.ts';
import { instantiateCatalogDevice } from './parameterConditions.ts';

test('parseKnxprodXmlFiles extracts memoryMap segments, tables, parameter memory offsets, and compiles binary KNX image', () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<KNX xmlns="http://knx.org/xml/project/21">
  <ManufacturerData>
    <Manufacturer RefId="M-00FA" Name="OpenKNX Test">
      <ApplicationPrograms>
        <ApplicationProgram Id="APP-1" Name="OpenSwitch" ApplicationNumber="10" ApplicationVersion="1" MaskVersion="MV-07B0">
          <Static>
            <Code>
              <RelativeSegment Id="SEG-PAR" Name="Parameters" Size="16" Offset="16384" LoadStateMachine="4" />
            </Code>
            <AddressTable CodeSegment="SEG-PAR" Offset="0" MaxEntries="16" />
            <AssociationTable CodeSegment="SEG-PAR" Offset="6" MaxEntries="16" />
            <ParameterTypes>
              <ParameterType Id="PT-MODE">
                <TypeRestriction Base="Value" SizeInBit="4">
                  <Enumeration Value="1" Text="Schalten" />
                  <Enumeration Value="2" Text="Dimmen" />
                </TypeRestriction>
              </ParameterType>
              <ParameterType Id="PT-DELAY">
                <TypeNumber SizeInBit="8" Type="unsignedInt" minInclusive="0" maxInclusive="255" />
              </ParameterType>
            </ParameterTypes>
            <Parameters>
              <Parameter Id="P-MODE" Name="Mode" ParameterType="PT-MODE" Text="Betriebsart" Value="2">
                <Memory CodeSegment="SEG-PAR" Offset="12" BitOffset="0" />
              </Parameter>
              <Parameter Id="P-DELAY" Name="Delay" ParameterType="PT-DELAY" Text="Nachlauf" Value="15">
                <Memory CodeSegment="SEG-PAR" Offset="13" BitOffset="0" />
              </Parameter>
            </Parameters>
            <ParameterRefs>
              <ParameterRef Id="PR-MODE" RefId="P-MODE" />
              <ParameterRef Id="PR-DELAY" RefId="P-DELAY" />
            </ParameterRefs>
            <ComObjectTable>
              <ComObject Id="CO-0" Number="0" Name="KanalA" Text="Kanal A Schalten" FunctionText="Schalten" ObjectSize="1 Bit" DatapointType="DPST-1-1" CommunicationFlag="Enabled" ReadFlag="Disabled" WriteFlag="Enabled" TransmitFlag="Disabled" UpdateFlag="Disabled" />
            </ComObjectTable>
            <ComObjectRefs>
              <ComObjectRef Id="COR-0" RefId="CO-0" />
            </ComObjectRefs>
            <LoadProcedures>
              <LoadProcedure>
                <LdCtrlLoadCompleted LsmIdx="4" />
              </LoadProcedure>
            </LoadProcedures>
          </Static>
          <Dynamic>
            <ChannelIndependentBlock>
              <ParameterBlock Id="PB-1" Name="General" Text="Allgemein">
                <ParameterRefRef RefId="PR-MODE" />
                <ParameterRefRef RefId="PR-DELAY" />
                <ComObjectRefRef RefId="COR-0" />
              </ParameterBlock>
            </ChannelIndependentBlock>
          </Dynamic>
        </ApplicationProgram>
      </ApplicationPrograms>
      <Hardware>
        <Hardware2Programs>
          <Hardware2Program Id="H2P-1" MediumTypes="MT-0">
            <ApplicationProgramRef RefId="APP-1" />
          </Hardware2Program>
        </Hardware2Programs>
        <Products>
          <Product Id="PROD-1" Text="OpenSwitch 1-fach" OrderNumber="OSW-1" />
        </Products>
      </Hardware>
    </Manufacturer>
  </ManufacturerData>
</KNX>`;

  const parsed = parseKnxprodXmlFiles({ 'OpenSwitch.xml': xml }, 'OpenSwitch.xml');
  assert.equal(parsed.items.length, 1);
  const item = parsed.items[0];
  assert.ok(item.memoryMap);
  assert.equal(item.memoryMap.segments.length, 1);
  assert.equal(item.memoryMap.parameterRefs.length, 2);

  const dev = instantiateCatalogDevice(item, 'DEV-1', 1, 1, 12);
  dev.comObjects[0].groupAddressIds = ['GA-1'];

  const project: KnxProject = {
    id: 'P-1',
    name: 'Test',
    projectNumber: 'T1',
    etsVersion: 'KNX XML v21',
    groupAddressStyle: 'ThreeLevel',
    comment: '',
    lastModified: '2026-11-25',
    sourceFormat: 'xml',
    areas: [],
    lines: [],
    devices: [dev],
    spaces: [],
    groupRanges: [],
    groupAddresses: [
      {
        id: 'GA-1',
        main: 1,
        middle: 0,
        sub: 5,
        address: '1/0/5',
        name: 'Licht A',
        dpt: '1.001',
        description: '',
      },
    ],
  };

  const compiled = compileDeviceMemoryImage(dev, project);
  assert.equal(compiled.canWriteApplicationMemory, true);
  assert.equal(compiled.parameterCount, 2);
  assert.equal(compiled.addressTableCount, 1);
  assert.equal(compiled.associationCount, 1);
  assert.ok(compiled.writes.length >= 1);

  const segWrite0 = compiled.writes.find((w) => w.address === 16384);
  const segWrite1 = compiled.writes.find((w) => w.address === 16396);
  assert.ok(segWrite0 && segWrite1);
  const bytes0 = segWrite0.dataHex.split(' ');
  const bytes1 = segWrite1.dataHex.split(' ');
  // AddressTable: System B count=2 (00 02), own PA 1.1.12 (11 0C), GA 1/0/5 (08 05)
  assert.deepEqual(bytes0.slice(0, 6), ['00', '02', '11', '0C', '08', '05']);
  // AssociationTable at offset 6: System B count=1 (00 01), TSAP 1 (00 01), ASAP 0 (00 00)
  assert.deepEqual(bytes0.slice(6, 12), ['00', '01', '00', '01', '00', '00']);
  // Parameter offsets 12 (4-bit mode=2 -> upper nibble 0x20) and 13 (15 -> 0x0F)
  assert.equal(bytes1[0], '20');
  assert.equal(bytes1[1], '0F');
});

test('compileDeviceMemoryImage reports missing memory map honestly for non-.knxprod devices', () => {
  const project: KnxProject = {
    id: 'P-2',
    name: 'Demo',
    projectNumber: 'D1',
    etsVersion: 'KNX XML v21',
    groupAddressStyle: 'ThreeLevel',
    comment: '',
    lastModified: '2026-11-25',
    sourceFormat: 'demo',
    areas: [],
    lines: [],
    devices: [
      {
        id: 'D-NONE',
        name: 'Excel Device',
        manufacturer: 'MDT',
        orderNumber: 'BE-GT2',
        description: '',
        areaAddress: 1,
        lineAddress: 1,
        deviceAddress: 9,
        medium: 'TP',
        comObjects: [],
        parameters: [],
        programming: { Adr: false, Prg: false, Par: false, Grp: false, Cfg: false },
        lastModified: '2026-11-25',
      },
    ],
    spaces: [],
    groupRanges: [],
    groupAddresses: [],
  };

  const compiled = compileDeviceMemoryImage(project.devices[0], project);
  assert.equal(compiled.canWriteApplicationMemory, false);
  assert.ok(compiled.reasonIfUnavailable && compiled.reasonIfUnavailable.includes('.knxprod'));
});

test('buildManagementCemiFrame and parseManagementCemiFrame roundtrip TPCI & APCI management frames', () => {
  const readBroadcast = buildManagementCemiFrame({
    srcPa: '1.1.254',
    dstUint16: 0x0000,
    isGroupDestination: true,
    tpciByte: TPCI_DATA_BROADCAST,
    apci10: APCI_INDIVIDUAL_ADDR_READ,
  });
  const decRead = parseManagementCemiFrame(readBroadcast);
  assert.ok(decRead);
  assert.equal(decRead.srcPa, '1.1.254');
  assert.equal(decRead.apci10, APCI_INDIVIDUAL_ADDR_READ);

  const writePa = buildManagementCemiFrame({
    srcPa: '1.1.254',
    dstUint16: 0x0000,
    isGroupDestination: true,
    tpciByte: TPCI_DATA_BROADCAST,
    apci10: APCI_INDIVIDUAL_ADDR_WRITE,
    payload: Buffer.from([0x11, 0x04]),
  });
  const decWritePa = parseManagementCemiFrame(writePa);
  assert.ok(decWritePa);
  assert.equal(decWritePa.apci10, APCI_INDIVIDUAL_ADDR_WRITE);
  assert.deepEqual(Array.from(decWritePa.data), [0x11, 0x04]);

  const tConnect = buildManagementCemiFrame({
    srcPa: '1.1.254',
    dstUint16: 0x1104,
    isGroupDestination: false,
    tpciByte: TPCI_CONNECT,
  });
  const decConn = parseManagementCemiFrame(tConnect);
  assert.ok(decConn);
  assert.equal(decConn.isControl, true);
  assert.equal(decConn.tpciByte, TPCI_CONNECT);

  const tAck = buildManagementCemiFrame({
    srcPa: '1.1.254',
    dstUint16: 0x1104,
    isGroupDestination: false,
    tpciByte: TPCI_ACK_BASE | (3 << 2),
  });
  const decAck = parseManagementCemiFrame(tAck);
  assert.ok(decAck);
  assert.equal(decAck.seq, 3);

  const memWrite = buildManagementCemiFrame({
    srcPa: '1.1.254',
    dstUint16: 0x1104,
    isGroupDestination: false,
    tpciByte: 0x40 | (2 << 2),
    apci10: APCI_MEMORY_WRITE,
    apciLowData: 4,
    payload: Buffer.from([0x40, 0x00, 0xaa, 0xbb, 0xcc, 0xdd]),
  });
  const decMem = parseManagementCemiFrame(memWrite);
  assert.ok(decMem);
  assert.equal(decMem.isConnectedData, true);
  assert.equal(decMem.seq, 2);
  assert.equal(decMem.apci10, APCI_MEMORY_WRITE);
  assert.equal(decMem.apciLow6, 4);
  assert.deepEqual(Array.from(decMem.data), [0x40, 0x00, 0xaa, 0xbb, 0xcc, 0xdd]);

  const propRead = buildManagementCemiFrame({
    srcPa: '1.1.254',
    dstUint16: 0x1104,
    isGroupDestination: false,
    tpciByte: 0x40 | (1 << 2),
    apci10: APCI_PROPERTY_VALUE_READ,
    payload: Buffer.from([0x00, 0x0c, 0x10, 0x01]),
  });
  const decProp = parseManagementCemiFrame(propRead);
  assert.ok(decProp);
  assert.equal(decProp.apci10, APCI_PROPERTY_VALUE_READ);
  assert.equal(decProp.seq, 1);

  const descRead = buildManagementCemiFrame({
    srcPa: '1.1.254',
    dstUint16: 0x1104,
    isGroupDestination: false,
    tpciByte: 0x40,
    apci10: APCI_DEVICE_DESCRIPTOR_READ,
    apciLowData: 0,
  });
  const decDesc = parseManagementCemiFrame(descRead);
  assert.ok(decDesc);
  assert.equal(decDesc.apci10, APCI_DEVICE_DESCRIPTOR_READ);

  // Extended 10-bit FunctionProperty opcodes (0x02C7 / 0x02C9) for OpenKNX OFM-FileTransferModule
  const ofmCmd = buildManagementCemiFrame({
    srcPa: '1.1.254',
    dstUint16: 0x110a,
    isGroupDestination: false,
    tpciByte: 0x40 | (4 << 2),
    apci10: APCI_FUNCTION_PROPERTY_COMMAND,
    payload: Buffer.from([159, 100]),
  });
  const decOfmCmd = parseManagementCemiFrame(ofmCmd);
  assert.ok(decOfmCmd);
  assert.equal(decOfmCmd.apci10, APCI_FUNCTION_PROPERTY_COMMAND);
  assert.equal(decOfmCmd.seq, 4);
  assert.deepEqual(Array.from(decOfmCmd.data), [159, 100]);

  const ofmResp = buildManagementCemiFrame({
    srcPa: '1.1.10',
    dstUint16: 0x11fe,
    isGroupDestination: false,
    tpciByte: 0x40 | (5 << 2),
    apci10: APCI_FUNCTION_PROPERTY_STATE_RESPONSE,
    payload: Buffer.from([159, 100, 0x00, 0x31, 0x2e, 0x32]),
  });
  const decOfmResp = parseManagementCemiFrame(ofmResp);
  assert.ok(decOfmResp);
  assert.equal(decOfmResp.apci10, APCI_FUNCTION_PROPERTY_STATE_RESPONSE);
  assert.deepEqual(Array.from(decOfmResp.data), [159, 100, 0x00, 0x31, 0x2e, 0x32]);
});

test('createSampleOpenKnxSensorBytes produces unencrypted OpenKNX .knxprod with compilable memory preview', async () => {
  const bytes = await createSampleOpenKnxSensorBytes();
  const parsed = await parseKnxprodBuffer(bytes, 'OpenKNX_OAM_Presence_OFM.knxprod');
  assert.equal(parsed.items.length, 1);
  const item = parsed.items[0];
  assert.ok(item.memoryMap);
  assert.equal(item.memoryMap.maskVersion, 'MV-07B0');

  const dev = instantiateCatalogDevice(item, 'D-OKNX-1', 1, 1, 20);
  const preview = compileDetailedMemoryPreview(dev, {
    id: 'P-OKNX',
    name: 'OpenKNX Demo',
    projectNumber: 'OK1',
    etsVersion: 'KNX XML v21',
    groupAddressStyle: 'ThreeLevel',
    comment: '',
    lastModified: '2026-12-03',
    sourceFormat: 'xml',
    areas: [],
    lines: [],
    devices: [dev],
    spaces: [],
    groupRanges: [],
    groupAddresses: [],
  });

  assert.equal(preview.canWriteApplicationMemory, true);
  assert.equal(preview.parameterCount, 4);
  assert.equal(preview.segmentPreviews.length, 1);
  assert.equal(preview.segmentPreviews[0].baseAddress, 16384);
  assert.equal(preview.segmentPreviews[0].bytes.length, 64);
  // Parameter HeartbeatSec = 300 (0x012C) at Offset 44..45
  assert.equal(preview.segmentPreviews[0].bytes[44], 0x01);
  assert.equal(preview.segmentPreviews[0].bytes[45], 0x2c);
  // LuxSchwelle = 350 (0x015E) at Offset 49..50
  assert.equal(preview.segmentPreviews[0].bytes[49], 0x01);
  assert.equal(preview.segmentPreviews[0].bytes[50], 0x5e);
});
