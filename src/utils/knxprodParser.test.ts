import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { createSampleMdtKnxprodBytes, parseKnxprodBuffer } from './knxprodParser';
import { getVisibleComObjects, getVisibleParameters, instantiateCatalogDevice } from './parameterConditions';

test('parseKnxprodBuffer extracts MDT products, enum parameters, and ComObjects from .knxprod ZIP', async () => {
  const bytes = await createSampleMdtKnxprodBytes();
  const res = await parseKnxprodBuffer(bytes, 'MDT_AKS_AKK.knxprod');

  assert.equal(res.manufacturer, 'MDT technologies');
  assert.equal(res.items.length, 2);

  const aks = res.items[0];
  assert.equal(aks.orderNumber, 'AKS-0816.03');
  assert.equal(aks.category, 'Schaltaktor');
  assert.equal(aks.defaultComObjects.length, 3);
  assert.equal(aks.defaultComObjects[2].dpt, '14.056');

  const opMode = aks.defaultParameters.find((p) => p.label === 'Kanal A: Betriebsart');
  assert.ok(opMode);
  assert.equal(opMode.type, 'select');
  assert.equal(opMode.options?.length, 3);
});

test('parseKnxprodBuffer detects encrypted/signed .knxprod with helpful guidance', async () => {
  const zip = new JSZip();
  zip.file('M-0083/signed_payload.zip', new Uint8Array([1, 2, 3]));
  const bytes = await zip.generateAsync({ type: 'uint8array' });

  await assert.rejects(
    () => parseKnxprodBuffer(bytes, 'encrypted_mdt.knxprod'),
    /signierte\/verschlüsselte Daten/
  );
});

test('parseKnxprodBuffer supports standalone OpenKNX / manufacturer XML with numeric bounds', async () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<KNX xmlns="http://knx.org/xml/project/21">
  <ManufacturerData>
    <Manufacturer RefId="M-00FA">
      <ApplicationPrograms>
        <ApplicationProgram Id="APP-OPENKNX" Name="OpenKNX PresenceModule v2">
          <Static>
            <ParameterTypes>
              <ParameterType Id="PT-HOLD" Name="Hold">
                <TypeNumber SizeInBit="16" minInclusive="5" maxInclusive="1800" />
              </ParameterType>
            </ParameterTypes>
            <Parameters>
              <Parameter Id="P-HOLD" Name="HoldTime" ParameterType="PT-HOLD" Text="Nachlaufzeit (s)" Value="300" />
            </Parameters>
            <ComObjectTable>
              <ComObject Id="O-1" Name="Presence" Text="Präsenz Ausgang" FunctionText="Schalten" Number="0" ObjectSize="1 Bit" DatapointType="DPST-1-1" CommunicationFlag="Enabled" WriteFlag="Disabled" TransmitFlag="Enabled" />
            </ComObjectTable>
          </Static>
        </ApplicationProgram>
      </ApplicationPrograms>
    </Manufacturer>
  </ManufacturerData>
</KNX>`;

  const bytes = new TextEncoder().encode(xml);
  const res = await parseKnxprodBuffer(bytes, 'OpenKNX_Presence.xml');
  assert.equal(res.manufacturer, 'OpenKNX / Selfbus');
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].defaultParameters[0].min, 5);
  assert.equal(res.items[0].defaultParameters[0].max, 1800);
  assert.equal(res.items[0].defaultParameters[0].value, 300);
  assert.equal(res.items[0].defaultComObjects[0].dpt, '1.001');
});

test('parseKnxprodBuffer parses multi-product Glastaster II XML with Languages, Union, Dynamic tree, and >24 parameters', async () => {
  const zip = new JSZip();

  // Hardware 1 has an old app; Hardware 2 is Glastaster II Smart with its own app
  const hardwareXml = `<?xml version="1.0" encoding="utf-8"?>
<KNX xmlns="http://knx.org/xml/project/21">
  <ManufacturerData>
    <Manufacturer RefId="M-0083">
      <Hardware>
        <Hardware Id="H-OLD" Name="Legacy">
          <Products>
            <Product Id="P-OLD" Text="MDT Taster Basic" OrderNumber="BE-TA5504.01" />
          </Products>
          <Hardware2Programs>
            <Hardware2Program Id="H2P-OLD" MediumTypes="MT-0">
              <ApplicationProgramRef RefId="APP-OLD" />
            </Hardware2Program>
          </Hardware2Programs>
        </Hardware>
        <Hardware Id="H-GT2" Name="Glastaster II Smart">
          <Products>
            <Product Id="P-GT2" Text="MDT Glastaster II Smart" OrderNumber="BE-GT2TW.01" VisibleDescription="Glastaster II mit Farbdisplay und Temperatursensor" />
          </Products>
          <Hardware2Programs>
            <Hardware2Program Id="H2P-GT2" MediumTypes="MT-0">
              <ApplicationProgramRef RefId="APP-GT2" />
            </Hardware2Program>
          </Hardware2Programs>
        </Hardware>
      </Hardware>
    </Manufacturer>
  </ManufacturerData>
</KNX>`;

  // Generate 30 parameters across sections + Dynamic conditions + Languages de-DE
  const extraParamDefs: string[] = [];
  const extraParamRefs: string[] = [];
  const extraDynamicRefs: string[] = [];
  for (let i = 1; i <= 28; i++) {
    extraParamDefs.push(`<Parameter Id="P-EXT-${i}" Name="Led_${i}" ParameterType="PT-BOOL" Value="1" />`);
    extraParamRefs.push(`<ParameterRef Id="PR-EXT-${i}" RefId="P-EXT-${i}" Text="LED-Kanal ${i} Helligkeit" />`);
    extraDynamicRefs.push(`<ParameterRefRef RefId="PR-EXT-${i}" />`);
  }

  const appGt2Xml = `<?xml version="1.0" encoding="utf-8"?>
<KNX xmlns="http://knx.org/xml/project/21">
  <ManufacturerData>
    <Manufacturer RefId="M-0083">
      <ApplicationPrograms>
        <ApplicationProgram Id="APP-OLD" Name="Legacy App">
          <Static>
            <Parameters><Parameter Id="P-LEGACY" Name="LegacyOnly" Text="Legacy" Value="1" /></Parameters>
            <ComObjectTable />
          </Static>
        </ApplicationProgram>
        <ApplicationProgram Id="APP-GT2" Name="Glastaster II Smart v2.4">
          <Static>
            <ParameterTypes>
              <ParameterType Id="PT-BOOL" Name="Bool">
                <TypeRestriction Base="Value" SizeInBit="1">
                  <Enumeration Id="EN-OFF" Value="0" Text="Disabled" />
                  <Enumeration Id="EN-ON" Value="1" Text="Enabled" />
                </TypeRestriction>
              </ParameterType>
              <ParameterType Id="PT-BTN" Name="BtnMode">
                <TypeRestriction Base="Value" SizeInBit="8">
                  <Enumeration Id="EN-BTN-0" Value="0" Text="Inactive" />
                  <Enumeration Id="EN-BTN-1" Value="1" Text="Switch" />
                  <Enumeration Id="EN-BTN-2" Value="2" Text="Blind" />
                </TypeRestriction>
              </ParameterType>
              <ParameterType Id="PT-TEMP" Name="TempOffset">
                <TypeFloat Encoding="IEEE-754 Single" minInclusive="-5" maxInclusive="5" />
              </ParameterType>
              <ParameterType Id="PT-TIME" Name="DisplayTimeout">
                <TypeTime SizeInBit="16" Unit="Seconds" minInclusive="5" maxInclusive="300" />
              </ParameterType>
              <ParameterType Id="PT-LABEL" Name="DisplayText">
                <TypeText SizeInBit="112" />
              </ParameterType>
            </ParameterTypes>
            <Parameters>
              <Parameter Id="P-INTERNAL" Name="HwVariant" Access="None" ParameterType="PT-BOOL" Value="1" />
              <Union SizeInBit="16">
                <Memory CodeSegment="CS-1" Offset="0" BitOffset="0" />
                <Parameter Id="P-BTN-FUNC" Name="BtnFunc" ParameterType="PT-BTN" Value="0" />
                <Parameter Id="P-TEMP-OFF" Name="TempOffset" ParameterType="PT-TEMP" Value="0" />
              </Union>
              <Parameter Id="P-DISP-TIME" Name="DispTime" ParameterType="PT-TIME" Value="30" />
              <Parameter Id="P-DISP-TEXT" Name="DispText" ParameterType="PT-LABEL" Value="Wohnzimmer" />
              ${extraParamDefs.join('\n')}
            </Parameters>
            <ParameterRefs>
              <ParameterRef Id="PR-INTERNAL" RefId="P-INTERNAL" Access="None" />
              <ParameterRef Id="PR-BTN-1" RefId="P-BTN-FUNC" Value="0" />
              <ParameterRef Id="PR-BTN-2" RefId="P-BTN-FUNC" Value="1" />
              <ParameterRef Id="PR-TEMP-OFF" RefId="P-TEMP-OFF" SuffixText="K" />
              <ParameterRef Id="PR-DISP-TIME" RefId="P-DISP-TIME" />
              <ParameterRef Id="PR-DISP-TEXT" RefId="P-DISP-TEXT" />
              ${extraParamRefs.join('\n')}
            </ParameterRefs>
            <ComObjectTable>
              <ComObject Id="O-SW" Name="Switch" Text="Switch" Number="0" ObjectSize="1 Bit" DatapointType="DPST-1-1 DPST-1-8" CommunicationFlag="Enabled" TransmitFlag="Enabled" WriteFlag="Disabled" />
              <ComObject Id="O-TEMP" Name="Temp" Text="Temperature" Number="10" ObjectSize="2 Byte" DatapointType="DPST-9-1" CommunicationFlag="Enabled" ReadFlag="Enabled" TransmitFlag="Enabled" WriteFlag="Disabled" />
            </ComObjectTable>
            <ComObjectRefs>
              <ComObjectRef Id="OR-SW-1" RefId="O-SW" />
              <ComObjectRef Id="OR-SW-2" RefId="O-SW" />
              <ComObjectRef Id="OR-BLIND-1" RefId="O-SW" DatapointType="DPST-1-8" />
              <ComObjectRef Id="OR-TEMP" RefId="O-TEMP" />
            </ComObjectRefs>
          </Static>
          <Dynamic>
            <ChannelIndependentBlock>
              <ParameterBlock Id="PB-GEN" Text="General">
                <ParameterRefRef RefId="PR-DISP-TIME" />
                <ParameterRefRef RefId="PR-DISP-TEXT" />
                <ParameterRefRef RefId="PR-TEMP-OFF" />
                <ComObjectRefRef RefId="OR-TEMP" />
                <choose ParamRefId="PR-INTERNAL">
                  <when test="1">${extraDynamicRefs.join('')}</when>
                </choose>
              </ParameterBlock>
            </ChannelIndependentBlock>
            <Channel Id="CH-T1" Text="Taste 1">
              <ParameterBlock Id="PB-T1" Text="Taste 1">
                <ParameterRefRef RefId="PR-BTN-1" />
                <choose ParamRefId="PR-BTN-1">
                  <when test="1">
                    <ComObjectRefRef RefId="OR-SW-1" />
                  </when>
                  <when test="2">
                    <ComObjectRefRef RefId="OR-BLIND-1" />
                  </when>
                </choose>
              </ParameterBlock>
            </Channel>
            <Channel Id="CH-T2" Text="Taste 2">
              <ParameterBlock Id="PB-T2" Text="Taste 2">
                <ParameterRefRef RefId="PR-BTN-2" />
                <choose ParamRefId="PR-BTN-2">
                  <when test="1">
                    <ComObjectRefRef RefId="OR-SW-2" />
                  </when>
                </choose>
              </ParameterBlock>
            </Channel>
          </Dynamic>
          <Languages>
            <Language Identifier="de-DE">
              <TranslationUnit RefId="APP-GT2">
                <TranslationElement RefId="PB-GEN">
                  <Translation AttributeName="Text" Text="Allgemein &amp; Display" />
                </TranslationElement>
                <TranslationElement RefId="EN-BTN-0">
                  <Translation AttributeName="Text" Text="nicht aktiv" />
                </TranslationElement>
                <TranslationElement RefId="EN-BTN-1">
                  <Translation AttributeName="Text" Text="Schalten" />
                </TranslationElement>
                <TranslationElement RefId="EN-BTN-2">
                  <Translation AttributeName="Text" Text="Jalousie" />
                </TranslationElement>
                <TranslationElement RefId="PR-BTN-1">
                  <Translation AttributeName="Text" Text="Taste 1: Funktion" />
                </TranslationElement>
                <TranslationElement RefId="PR-BTN-2">
                  <Translation AttributeName="Text" Text="Taste 2: Funktion" />
                </TranslationElement>
                <TranslationElement RefId="PR-TEMP-OFF">
                  <Translation AttributeName="Text" Text="Temperatur-Abgleich" />
                </TranslationElement>
                <TranslationElement RefId="PR-DISP-TIME">
                  <Translation AttributeName="Text" Text="Display-Abschaltzeit" />
                </TranslationElement>
                <TranslationElement RefId="PR-DISP-TEXT">
                  <Translation AttributeName="Text" Text="Begrüßungstext Display" />
                </TranslationElement>
                <TranslationElement RefId="OR-SW-1">
                  <Translation AttributeName="Text" Text="Taste 1: Schalten" />
                </TranslationElement>
                <TranslationElement RefId="OR-SW-2">
                  <Translation AttributeName="Text" Text="Taste 2: Schalten" />
                </TranslationElement>
                <TranslationElement RefId="OR-BLIND-1">
                  <Translation AttributeName="Text" Text="Taste 1: Auf / Ab" />
                </TranslationElement>
                <TranslationElement RefId="OR-TEMP">
                  <Translation AttributeName="Text" Text="Ist-Temperatur" />
                </TranslationElement>
              </TranslationUnit>
            </Language>
          </Languages>
        </ApplicationProgram>
      </ApplicationPrograms>
    </Manufacturer>
  </ManufacturerData>
</KNX>`;

  zip.file('M-0083/Hardware.xml', hardwareXml);
  zip.file('M-0083/APP-GT2.xml', appGt2Xml);

  const bytes = await zip.generateAsync({ type: 'uint8array' });
  const res = await parseKnxprodBuffer(bytes, 'MDT_Glastaster_II.knxprod');

  const gt2 = res.items.find((i) => i.orderNumber === 'BE-GT2TW.01');
  assert.ok(gt2, 'BE-GT2TW.01 product should be present');
  assert.equal(gt2.category, 'Tastsensor');
  // Must NOT be truncated at 24 and must NOT use Legacy App!
  assert.ok(gt2.defaultParameters.length > 30, `Expected >30 parameters, got ${gt2.defaultParameters.length}`);
  assert.equal(gt2.defaultParameters.some((p) => p.label === 'Legacy'), false);

  // Access="None" internal parameter must be excluded from UI parameters
  assert.equal(gt2.defaultParameters.some((p) => p.name === 'HwVariant'), false);

  // German <Languages> translations + shared ParameterRef instances + Union + TypeTime + TypeFloat + TypeText
  const t1 = gt2.defaultParameters.find((p) => p.label === 'Taste 1: Funktion');
  const t2 = gt2.defaultParameters.find((p) => p.label === 'Taste 2: Funktion');
  assert.ok(t1 && t2, 'Both Taste 1 and Taste 2 sharing RefId P-BTN-FUNC must be preserved');
  assert.equal(t1.section, 'Taste 1');
  assert.equal(t2.section, 'Taste 2');
  assert.equal(t1.options?.find((o) => o.value === '1')?.label, 'Schalten');

  const tempOff = gt2.defaultParameters.find((p) => p.label === 'Temperatur-Abgleich');
  assert.ok(tempOff);
  assert.equal(tempOff.value, 0, 'Numeric value 0 must not fall back to min (-5)');
  assert.equal(tempOff.min, -5);
  assert.equal(tempOff.max, 5);
  assert.equal(tempOff.unit, 'K');
  assert.equal(tempOff.section, 'Allgemein & Display');

  const dispTime = gt2.defaultParameters.find((p) => p.label === 'Display-Abschaltzeit');
  assert.ok(dispTime);
  assert.equal(dispTime.unit, 's');
  assert.equal(dispTime.value, 30);

  const dispText = gt2.defaultParameters.find((p) => p.label === 'Begrüßungstext Display');
  assert.ok(dispText);
  assert.equal(dispText.type, 'text');
  assert.equal(dispText.value, 'Wohnzimmer');

  // Instantiate device and test live <choose>/<when> toggling for Taste 1
  const dev = instantiateCatalogDevice(gt2, 'D-GT2', 1, 1, 20);
  const initialCos = getVisibleComObjects(dev.comObjects, dev.parameters);
  // Initially: Ist-Temperatur + Taste 2 Schalten (Taste 1 is 0 = inactive)
  assert.equal(initialCos.some((c) => c.name === 'Taste 1: Schalten'), false);
  assert.equal(initialCos.some((c) => c.name === 'Taste 2: Schalten'), true);
  assert.equal(initialCos.some((c) => c.name === 'Ist-Temperatur'), true);

  // Switch Taste 1 to '2' (Jalousie) -> Taste 1: Auf / Ab (DPT 1.008) appears!
  const t1Param = dev.parameters.find((p) => p.label === 'Taste 1: Funktion')!;
  const updatedParams = dev.parameters.map((p) =>
    p.id === t1Param.id ? { ...p, value: '2' } : p
  );
  assert.equal(getVisibleParameters(updatedParams).length, dev.parameters.length);
  const blindCos = getVisibleComObjects(dev.comObjects, updatedParams);
  const t1BlindCo = blindCos.find((c) => c.name === 'Taste 1: Auf / Ab');
  assert.ok(t1BlindCo);
  assert.equal(t1BlindCo.dpt, '1.008');
});

test('parseKnxprodBuffer preserves native de-DE labels when only en-US exists in Languages, cleans {{0:...}} placeholders, and clusters nested ParameterBlock + ParameterSeparator on params and KOs', async () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<KNX xmlns="http://knx.org/xml/project/21">
  <ManufacturerData>
    <Manufacturer RefId="M-0083" Name="MDT technologies">
      <Hardware>
        <Hardware Id="H-GT2" Name="Glastaster II">
          <Products>
            <Product Id="P-GT2" Text="MDT Glastaster II Smart" OrderNumber="BE-GT2TW.02" />
          </Products>
          <Hardware2Programs>
            <Hardware2Program Id="H2P-GT2" MediumTypes="MT-0">
              <ApplicationProgramRef RefId="APP-GT2" />
            </Hardware2Program>
          </Hardware2Programs>
        </Hardware>
      </Hardware>
      <ApplicationPrograms>
        <ApplicationProgram Id="APP-GT2" Name="GT2 App" DefaultLanguage="de-DE">
          <Static>
            <ParameterTypes>
              <ParameterType Id="PT-FUNC" Name="BtnFunc">
                <TypeRestriction Base="Value" SizeInBit="8">
                  <Enumeration Id="EN-0" Value="0" Text="Nicht aktiv" />
                  <Enumeration Id="EN-1" Value="1" Text="Schalten / Dimmen" />
                </TypeRestriction>
              </ParameterType>
              <ParameterType Id="PT-CMD" Name="Cmd">
                <TypeRestriction Base="Value" SizeInBit="8">
                  <Enumeration Id="EN-C1" Value="1" Text="Umschalten" />
                  <Enumeration Id="EN-C2" Value="2" Text="Ein" />
                </TypeRestriction>
              </ParameterType>
            </ParameterTypes>
            <Parameters>
              <Parameter Id="P-FUNC" Name="Btn1Func" ParameterType="PT-FUNC" Text="Funktion der Taste" Value="1" />
              <Parameter Id="P-SHORT" Name="Btn1Short" ParameterType="PT-CMD" Text="{{0:Taste 1}} Kurzer Tastendruck" Value="1" />
            </Parameters>
            <ParameterRefs>
              <ParameterRef Id="PR-FUNC" RefId="P-FUNC" Text="Funktion der Taste" />
              <ParameterRef Id="PR-SHORT" RefId="P-SHORT" Text="{{0:Taste 1}} Kurzer Tastendruck" />
            </ParameterRefs>
            <ComObjectTable>
              <ComObject Id="O-SW" Name="Tastenfunktion" Text="{{0:Tastenpaar 1/2}} Schalten" FunctionText="Ein/Aus" Number="5" ObjectSize="1 Bit" DatapointType="DPST-1-1" CommunicationFlag="Enabled" TransmitFlag="Enabled" WriteFlag="Disabled" />
            </ComObjectTable>
            <ComObjectRefs>
              <ComObjectRef Id="OR-SW" RefId="O-SW" Text="{{0:Tastenpaar 1/2}} Schalten" FunctionText="Ein/Aus" />
            </ComObjectRefs>
          </Static>
          <Dynamic>
            <Channel Id="CH-12" Text="{{0:Tastenpaar 1/2}}">
              <ParameterBlock Id="PB-CH12" Text="Tastenpaar 1/2">
                <ParameterRefRef RefId="PR-FUNC" />
                <choose ParamRefId="PR-FUNC">
                  <when test="1">
                    <ParameterBlock Id="PB-SHORT" Text="Kurzer Tastendruck">
                      <ParameterSeparator Id="PS-SW" Text="Schalten / Dimmen" />
                      <ParameterRefRef RefId="PR-SHORT" />
                      <ComObjectRefRef RefId="OR-SW" />
                    </ParameterBlock>
                  </when>
                </choose>
              </ParameterBlock>
            </Channel>
          </Dynamic>
          <Languages>
            <Language Identifier="en-US">
              <TranslationUnit RefId="APP-GT2">
                <TranslationElement RefId="CH-12">
                  <Translation AttributeName="Text" Text="Button Pair 1/2" />
                </TranslationElement>
                <TranslationElement RefId="PB-SHORT">
                  <Translation AttributeName="Text" Text="Short Button Press" />
                </TranslationElement>
                <TranslationElement RefId="PR-FUNC">
                  <Translation AttributeName="Text" Text="Button Function" />
                </TranslationElement>
                <TranslationElement RefId="EN-1">
                  <Translation AttributeName="Text" Text="Switch / Dim" />
                </TranslationElement>
                <TranslationElement RefId="OR-SW">
                  <Translation AttributeName="Text" Text="Button Pair 1/2 Switch" />
                </TranslationElement>
              </TranslationUnit>
            </Language>
          </Languages>
        </ApplicationProgram>
      </ApplicationPrograms>
    </Manufacturer>
  </ManufacturerData>
</KNX>`;

  const bytes = new TextEncoder().encode(xml);
  const res = await parseKnxprodBuffer(bytes, 'GT2_deDE.xml');
  const item = res.items[0];
  assert.ok(item);

  const funcParam = item.defaultParameters.find((p) => p.label === 'Funktion der Taste');
  assert.ok(funcParam, 'German native Parameter Text must NOT be overwritten by en-US');
  assert.equal(funcParam.section, 'Tastenpaar 1/2');
  assert.equal(funcParam.options?.find((o) => o.value === '1')?.label, 'Schalten / Dimmen');

  const shortParam = item.defaultParameters.find((p) => p.name === 'Btn1Short');
  assert.ok(shortParam);
  assert.equal(shortParam.label, 'Taste 1 Kurzer Tastendruck');
  assert.equal(shortParam.section, 'Tastenpaar 1/2');
  assert.equal(shortParam.subSection, 'Kurzer Tastendruck · Schalten / Dimmen');

  const swCo = item.defaultComObjects.find((c) => c.number === 5);
  assert.ok(swCo);
  assert.equal(swCo.name, 'Tastenpaar 1/2 Schalten');
  assert.equal(swCo.section, 'Tastenpaar 1/2');
  assert.equal(swCo.subSection, 'Kurzer Tastendruck · Schalten / Dimmen');
  assert.ok(swCo.visibleWhen && swCo.visibleWhen.length > 0);
});

test('parseKnxprodBuffer handles ">" inside quoted attributes, ModuleDef/Module expansion with NumericArg/TextArg, Inline ParameterBlock, ParamRefId block title, and CatalogItem enrichment', async () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<KNX xmlns="http://knx.org/xml/project/21">
  <ManufacturerData>
    <Manufacturer RefId="M-0083" Name="MDT technologies">
      <Catalog>
        <CatalogSection Id="CS-TAST" Name="Tastsensoren">
          <CatalogItem Id="CI-GT2" Name="Glastaster II Smart (Katalog)" Number="1" VisibleDescription="6-fach Tastsensor mit Farbdisplay und Temp.-Sensor" ProductRefId="P-GT2" Hardware2ProgramRefId="H2P-GT2" />
        </CatalogSection>
      </Catalog>
      <Hardware>
        <Hardware Id="H-GT2" Name="Glastaster II">
          <Products>
            <Product Id="P-GT2" Text="GT2" OrderNumber="BE-GT2Tx.01" />
          </Products>
          <Hardware2Programs>
            <Hardware2Program Id="H2P-GT2" MediumTypes="MT-0">
              <ApplicationProgramRef RefId="APP-GT2-MOD" />
            </Hardware2Program>
          </Hardware2Programs>
        </Hardware>
      </Hardware>
      <ApplicationPrograms>
        <ApplicationProgram Id="APP-GT2-MOD" Name="GT2 Module App" DefaultLanguage="de-DE">
          <Static>
            <ParameterTypes>
              <ParameterType Id="PT-NUM" Name="Threshold">
                <TypeNumber SizeInBit="8" minInclusive="0" maxInclusive="10" />
              </ParameterType>
              <ParameterType Id="PT-MODE" Name="Mode">
                <TypeRestriction Base="Value" SizeInBit="8">
                  <Enumeration Id="EN-OFF" Value="0" Text="Deaktiviert" />
                  <Enumeration Id="EN-GT2" Value="3" Text="Wert > 2 aktiv" />
                </TypeRestriction>
              </ParameterType>
            </ParameterTypes>
            <Parameters>
              <Parameter Id="P-CNT" Name="Count" ParameterType="PT-NUM" Text="Anzahl Statuszeilen (Wert > 0)" Value="3" />
              <Parameter Id="P-CHAN-MODE" Name="ChanMode" ParameterType="PT-MODE" Text="Modus" Value="0" />
              <Parameter Id="P-CHAN-DELAY" Name="ChanDelay" ParameterType="PT-NUM" Text="{{0:Kanal}} Verzögerung" Value="2" />
              <Parameter Id="P-BTN-TITLE" Name="BtnTitle" ParameterType="PT-NUM" Text="Tastenfunktionen" Value="1" />
              <Parameter Id="P-INLINE-OPT" Name="InlineOpt" ParameterType="PT-NUM" Text="Helligkeit" Value="5" />
            </Parameters>
            <ParameterRefs>
              <ParameterRef Id="PR-CNT" RefId="P-CNT" Text="Anzahl Statuszeilen (Wert > 0)" />
              <ParameterRef Id="PR-CHAN-MODE" RefId="P-CHAN-MODE" Text="Modus" />
              <ParameterRef Id="PR-CHAN-DELAY" RefId="P-CHAN-DELAY" />
              <ParameterRef Id="PR-BTN-TITLE" RefId="P-BTN-TITLE" />
              <ParameterRef Id="PR-INLINE-OPT" RefId="P-INLINE-OPT" />
            </ParameterRefs>
            <ComObjectTable>
              <ComObject Id="O-MOD" Name="ModObj" Text="{{0:Kanal}} Ausgang" Number="5" ObjectSize="1 Bit" DatapointType="DPST-1-1" CommunicationFlag="Enabled" TransmitFlag="Enabled" WriteFlag="Disabled" />
            </ComObjectTable>
            <ComObjectRefs>
              <ComObjectRef Id="OR-MOD" RefId="O-MOD" Text="{{0:Kanal}} Ausgang" />
            </ComObjectRefs>
          </Static>
          <ModuleDefs>
            <ModuleDef Id="MD-LOGIC">
              <Arguments>
                <Argument Id="ARG-NAME" Name="NameArg" Type="Text" />
                <Argument Id="ARG-KO" Name="ComObjectOffset" Type="Numeric" />
              </Arguments>
              <Dynamic>
                <ParameterBlock Id="PB-MOD" Text="{{0:Logik}}">
                  <ParameterRefRef RefId="PR-CHAN-MODE" />
                  <choose ParamRefId="PR-CHAN-MODE">
                    <when test=">2">
                      <ParameterRefRef RefId="PR-CHAN-DELAY" />
                      <ComObjectRefRef RefId="OR-MOD" />
                    </when>
                  </choose>
                </ParameterBlock>
              </Dynamic>
            </ModuleDef>
          </ModuleDefs>
          <Dynamic>
            <ParameterBlock Id="PB-DISPLAY" Text="Bedienen / Anzeige">
              <ParameterBlock Id="PB-INFO" Text="Infoanzeige">
                <ParameterRefRef RefId="PR-CNT" />
                <choose ParamRefId="PR-CNT">
                  <when test=">2">
                    <ParameterBlock Id="PB-INLINE" Text="InlineGruppe" Inline="true">
                      <ParameterRefRef RefId="PR-INLINE-OPT" />
                    </ParameterBlock>
                  </when>
                </choose>
              </ParameterBlock>
              <ParameterBlock Id="PB-NAMED-BY-REF" Name="InternalBlockName" ParamRefId="PR-BTN-TITLE">
                <ParameterRefRef RefId="PR-BTN-TITLE" />
              </ParameterBlock>
            </ParameterBlock>
            <ParameterBlock Id="PB-LOGIC-ROOT" Text="Logik">
              <Module Id="M-L1" RefId="MD-LOGIC">
                <TextArg RefId="ARG-NAME" Value="Logik 1" />
                <NumericArg RefId="ARG-KO" Value="0" />
              </Module>
              <Module Id="M-L2" RefId="MD-LOGIC">
                <TextArg RefId="ARG-NAME" Value="Logik 2" />
                <NumericArg RefId="ARG-KO" Value="10" />
              </Module>
            </ParameterBlock>
          </Dynamic>
          <Languages>
            <Language Identifier="en-US">
              <TranslationUnit RefId="APP-GT2-MOD">
                <TranslationElement RefId="PR-CNT">
                  <Translation AttributeName="Text" Text="Status line count" />
                </TranslationElement>
              </TranslationUnit>
            </Language>
          </Languages>
        </ApplicationProgram>
      </ApplicationPrograms>
    </Manufacturer>
  </ManufacturerData>
</KNX>`;

  const bytes = new TextEncoder().encode(xml);
  const res = await parseKnxprodBuffer(bytes, 'GT2_Modules_Quoted.xml');
  const item = res.items[0];
  assert.ok(item);

  // CatalogItem enrichment should upgrade terse Product Text/Description
  assert.equal(item.name, 'Glastaster II Smart (Katalog)');
  assert.match(item.description, /Farbdisplay/);

  // Native de-DE Parameter Text with ">" must survive even when ParameterRef has an en-US translation
  const cntParam = item.defaultParameters.find((p) => p.name === 'Count');
  assert.ok(cntParam);
  assert.equal(cntParam.label, 'Anzahl Statuszeilen (Wert > 0)');
  assert.equal(cntParam.section, 'Bedienen / Anzeige');
  assert.equal(cntParam.subSection, 'Infoanzeige');

  // Inline="true" ParameterBlock stays inside parent Infoanzeige subSection, condition test=">2" intact
  const inlineParam = item.defaultParameters.find((p) => p.name === 'InlineOpt');
  assert.ok(inlineParam);
  assert.equal(inlineParam.section, 'Bedienen / Anzeige');
  assert.equal(inlineParam.subSection, 'Infoanzeige · InlineGruppe');
  assert.equal(inlineParam.visibleWhen?.[0]?.test, '>2');

  // ParameterBlock with Name="InternalBlockName" + ParamRefId="PR-BTN-TITLE" should resolve title from PR-BTN-TITLE ("Tastenfunktionen")
  const btnTitleParam = item.defaultParameters.find((p) => p.name === 'BtnTitle');
  assert.ok(btnTitleParam);
  assert.equal(btnTitleParam.subSection, 'Tastenfunktionen');

  // ModuleDef instantiated twice: Logik 1 & Logik 2 with distinct param IDs, remapped conditions, and KO offsets 5 and 15
  const logicModes = item.defaultParameters.filter((p) => p.name === 'ChanMode');
  const logicDelays = item.defaultParameters.filter((p) => p.name === 'ChanDelay');
  assert.equal(logicModes.length, 2);
  assert.equal(logicDelays.length, 2);
  assert.notEqual(logicModes[0].id, logicModes[1].id);
  assert.equal(logicDelays[0].subSection, 'Logik 1');
  assert.equal(logicDelays[1].subSection, 'Logik 2');
  assert.equal(logicDelays[0].label, 'Logik 1 Verzögerung');
  assert.equal(logicDelays[1].label, 'Logik 2 Verzögerung');
  // Each Module's ChanDelay depends on ITS OWN remapped ChanMode parameter ID with test=">2"
  assert.equal(logicDelays[0].visibleWhen?.[0]?.paramId, logicModes[0].id);
  assert.equal(logicDelays[1].visibleWhen?.[0]?.paramId, logicModes[1].id);
  assert.equal(logicDelays[0].visibleWhen?.[0]?.test, '>2');

  const koNumbers = item.defaultComObjects.map((c) => c.number).sort((a, b) => a - b);
  assert.deepEqual(koNumbers, [5, 15]);
  const ko15 = item.defaultComObjects.find((c) => c.number === 15);
  assert.ok(ko15);
  assert.equal(ko15.name, 'Logik 2 Ausgang');
  assert.equal(ko15.section, 'Logik');
  assert.equal(ko15.subSection, 'Logik 2');
  assert.equal(ko15.visibleWhen?.[0]?.paramId, logicModes[1].id);
});

test('parseKnxprodBuffer supports TypeColor, TextParameterRefId on ParameterBlock/ParameterRefRef, forward choose in ModuleDef, Assign, and 3-level menuPath', async () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<KNX xmlns="http://knx.org/xml/project/21">
  <ManufacturerData>
    <Manufacturer RefId="M-0083" Name="MDT technologies">
      <ApplicationPrograms>
        <ApplicationProgram Id="APP-COLOR" Name="GT2 Button &amp; Color" DefaultLanguage="de-DE">
          <Static>
            <ParameterTypes>
              <ParameterType Id="PT-MODE" Name="BtnMode">
                <TypeRestriction Base="Value" SizeInBit="8">
                  <Enumeration Id="EN-0" Value="0" Text="nicht aktiv" />
                  <Enumeration Id="EN-1" Value="1" Text="Farbsteuerung RGB" />
                </TypeRestriction>
              </ParameterType>
              <ParameterType Id="PT-RGB" Name="RgbColor">
                <TypeColor Space="RGB" />
              </ParameterType>
              <ParameterType Id="PT-TXT" Name="LabelText">
                <TypeText SizeInBit="112" />
              </ParameterType>
              <ParameterType Id="PT-FLAG" Name="FeatureFlag">
                <TypeRestriction Base="Value" SizeInBit="1">
                  <Enumeration Id="EN-F0" Value="0" Text="Aus" />
                  <Enumeration Id="EN-F1" Value="1" Text="Ein" />
                </TypeRestriction>
              </ParameterType>
            </ParameterTypes>
            <Parameters>
              <Parameter Id="P-FEAT" Name="Feat" Access="None" ParameterType="PT-FLAG" Value="0" />
              <Parameter Id="P-BNAME" Name="BtnName" ParameterType="PT-TXT" Text="Bezeichnung" Value="Wohnzimmer Decke" />
              <Parameter Id="P-BMODE" Name="BtnMode" ParameterType="PT-MODE" Text="{{0:Taste}} Funktion" Value="0" />
              <Parameter Id="P-RGB" Name="BtnRgb" ParameterType="PT-RGB" Text="{{0:Taste}} Startfarbe" Value="#FF8800" />
            </Parameters>
            <ParameterRefs>
              <ParameterRef Id="PR-FEAT" RefId="P-FEAT" Access="None" />
              <ParameterRef Id="PR-BNAME" RefId="P-BNAME" />
              <ParameterRef Id="PR-BMODE" RefId="P-BMODE" />
              <ParameterRef Id="PR-RGB" RefId="P-RGB" />
            </ParameterRefs>
            <ComObjectTable />
          </Static>
          <ModuleDefs>
            <ModuleDef Id="MD-COLOR">
              <Arguments>
                <Argument Id="ARG-T" Name="Taste" Type="Text" />
              </Arguments>
              <Dynamic>
                <ParameterBlock Id="PB-BTN" Text="{{0:Taste}}">
                  <choose ParamRefId="PR-BMODE">
                    <when test="1">
                      <ParameterRefRef RefId="PR-RGB" TextParameterRefId="PR-BNAME" />
                    </when>
                  </choose>
                  <ParameterRefRef RefId="PR-BMODE" />
                </ParameterBlock>
              </Dynamic>
            </ModuleDef>
          </ModuleDefs>
          <Dynamic>
            <Assign TargetParamRefRef="PR-FEAT" Value="1" />
            <ParameterBlock Id="PB-ROOT" Text="Bedienen / Anzeige">
              <choose ParamRefId="PR-FEAT">
                <when test="1">
                  <ParameterBlock Id="PB-TASTEN" Text="Tastenfunktionen">
                    <ParameterBlock Id="PB-CH1" Name="PB_Internal" TextParameterRefId="PR-BNAME">
                      <ParameterRefRef RefId="PR-BNAME" />
                    </ParameterBlock>
                    <Module Id="M-1" RefId="MD-COLOR">
                      <TextArg RefId="ARG-T" Value="Taste 1" />
                    </Module>
                    <Module Id="M-2" RefId="MD-COLOR">
                      <TextArg RefId="ARG-T" Value="Taste 2" />
                    </Module>
                  </ParameterBlock>
                </when>
              </choose>
            </ParameterBlock>
          </Dynamic>
        </ApplicationProgram>
      </ApplicationPrograms>
    </Manufacturer>
  </ManufacturerData>
</KNX>`;

  const res = await parseKnxprodBuffer(new TextEncoder().encode(xml), 'GT2_Color.xml');
  const item = res.items[0];
  assert.ok(item);

  // <Assign TargetParamRefRef="PR-FEAT" Value="1" /> enabled the Access="None" branch!
  const bname = item.defaultParameters.find((p) => p.name === 'BtnName');
  assert.ok(bname);
  assert.deepEqual(bname.menuPath, ['Bedienen / Anzeige', 'Tastenfunktionen', 'Wohnzimmer Decke']);

  // Both Module instances resolved forward <choose ParamRefId="PR-BMODE"> BEFORE <ParameterRefRef RefId="PR-BMODE" />!
  const modes = item.defaultParameters.filter((p) => p.name === 'BtnMode');
  const rgbs = item.defaultParameters.filter((p) => p.name === 'BtnRgb');
  assert.equal(modes.length, 2);
  assert.equal(rgbs.length, 2);
  assert.equal(rgbs[0].unit, 'RGB');
  assert.equal(rgbs[0].label, 'Wohnzimmer Decke Startfarbe');
  assert.equal(rgbs[0].visibleWhen?.[0]?.paramId, modes[0].id);
  assert.equal(rgbs[1].visibleWhen?.[0]?.paramId, modes[1].id);
  assert.notEqual(modes[0].id, modes[1].id);
  assert.deepEqual(rgbs[1].menuPath, ['Bedienen / Anzeige', 'Tastenfunktionen', 'Taste 2']);
});

test('parseKnxprodBuffer supports UIHint (RadioButton/CheckBox), defaultValue, ParameterSeparator UIHints, Repeat Count expansion, and 4-level menuPath', async () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<KNX xmlns="http://knx.org/xml/project/21">
  <ManufacturerData>
    <Manufacturer RefId="M-0002" Name="ABB">
      <ApplicationPrograms>
        <ApplicationProgram Id="APP-SHUTTER" Name="JRA/S Blind Actuator" DefaultLanguage="de-DE">
          <Static>
            <ParameterTypes>
              <ParameterType Id="PT-MODE" Name="BlindType">
                <TypeRestriction Base="Value" SizeInBit="8" UIHint="RadioButton">
                  <Enumeration Id="EN-SHU" Value="0" Text="Jalousie (mit Lamellen)" />
                  <Enumeration Id="EN-ROL" Value="1" Text="Rollladen" />
                </TypeRestriction>
              </ParameterType>
              <ParameterType Id="PT-BOOL" Name="CheckOption">
                <TypeRestriction Base="Value" SizeInBit="1" UIHint="CheckBox">
                  <Enumeration Id="EN-NO" Value="0" Text="Aus" />
                  <Enumeration Id="EN-YES" Value="1" Text="Ein" />
                </TypeRestriction>
              </ParameterType>
              <ParameterType Id="PT-TIME" Name="TravelTime">
                <TypeNumber SizeInBit="16" minInclusive="5" maxInclusive="600" />
              </ParameterType>
            </ParameterTypes>
            <Parameters>
              <Parameter Id="P-BTYPE" Name="BlindType" ParameterType="PT-MODE" Text="Behangtyp" Value="0" />
              <Parameter Id="P-AUTO" Name="AutoStop" ParameterType="PT-BOOL" Text="Automatik bei Handbetrieb sperren" Value="1" />
              <Parameter Id="P-TRAVEL" Name="TravelUp" ParameterType="PT-TIME" Text="Fahrzeit Kanal {{0:K}}" SuffixText="s" Value="45" />
            </Parameters>
            <ParameterRefs>
              <ParameterRef Id="PR-BTYPE" RefId="P-BTYPE" />
              <ParameterRef Id="PR-AUTO" RefId="P-AUTO" />
              <ParameterRef Id="PR-TRAVEL" RefId="P-TRAVEL" />
            </ParameterRefs>
            <ComObjectTable />
          </Static>
          <Dynamic>
            <Channel Id="CH-OUT" Text="Ausgänge">
              <ParameterBlock Id="PB-ALL" Text="Rollladen / Jalousie">
                <ParameterBlock Id="PB-GRP" Text="Antriebskonfiguration">
                  <ParameterBlock Id="PB-FINE" Text="Sicherheit &amp; Zeiten">
                    <ParameterSeparator Id="PS-INFO" UIHint="Information" Text="Fahrzeit inkl. Toleranz angeben." />
                    <ParameterRefRef RefId="PR-BTYPE" />
                    <ParameterSeparator Id="PS-HR" UIHint="HorizontalRuler" />
                    <ParameterRefRef RefId="PR-AUTO" />
                    <Repeat Id="REP-CH" Count="3">
                      <ParameterRefRef RefId="PR-TRAVEL" />
                    </Repeat>
                  </ParameterBlock>
                </ParameterBlock>
              </ParameterBlock>
            </Channel>
          </Dynamic>
        </ApplicationProgram>
      </ApplicationPrograms>
    </Manufacturer>
  </ManufacturerData>
</KNX>`;

  const res = await parseKnxprodBuffer(new TextEncoder().encode(xml), 'ABB_JRA_Repeat.xml');
  const item = res.items[0];
  assert.ok(item);

  const blindType = item.defaultParameters.find((p) => p.name === 'BlindType');
  assert.ok(blindType);
  assert.equal(blindType.uiHint, 'radio');
  assert.equal(blindType.defaultValue, '0');
  assert.equal(blindType.separatorInfo, 'Fahrzeit inkl. Toleranz angeben.');
  assert.deepEqual(blindType.menuPath, [
    'Ausgänge',
    'Rollladen / Jalousie',
    'Antriebskonfiguration',
    'Sicherheit & Zeiten',
  ]);

  const autoStop = item.defaultParameters.find((p) => p.name === 'AutoStop');
  assert.ok(autoStop);
  assert.equal(autoStop.uiHint, 'checkbox');
  assert.equal(autoStop.defaultValue, '1');
  assert.equal(autoStop.separatorInfo, undefined);

  const travelParams = item.defaultParameters.filter((p) => p.name === 'TravelUp');
  assert.equal(travelParams.length, 3);
  assert.equal(new Set(travelParams.map((p) => p.id)).size, 3);
  assert.equal(travelParams[0].label, 'Fahrzeit Kanal 1');
  assert.equal(travelParams[2].label, 'Fahrzeit Kanal 3');
  assert.equal(travelParams[0].defaultValue, 45);
});

test('parseKnxprodBuffer skips empty wrapper ParameterBlocks, preserves Access="ReadOnly", and scopes non-Module deduplicated forward choose conditions', async () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<KNX xmlns="http://knx.org/xml/project/21">
  <ManufacturerData>
    <Manufacturer RefId="M-0083" Name="MDT technologies">
      <ApplicationPrograms>
        <ApplicationProgram Id="APP-GT2-WRAP" Name="GT2 Wrapper Test" DefaultLanguage="de-DE">
          <Static>
            <ParameterTypes>
              <ParameterType Id="PT-MODE" Name="BtnMode">
                <TypeRestriction Base="Value" SizeInBit="8">
                  <Enumeration Value="0" Text="Nicht aktiv" />
                  <Enumeration Value="1" Text="Schalten" />
                </TypeRestriction>
              </ParameterType>
              <ParameterType Id="PT-RO" Name="FwVer">
                <TypeText SizeInBit="64" />
              </ParameterType>
            </ParameterTypes>
            <Parameters>
              <Parameter Id="P-RO" Name="FirmwareInfo" Access="ReadOnly" ParameterType="PT-RO" Text="Applikations-Version" Value="V2.4" />
              <Parameter Id="P-BTN" Name="BtnFunc" ParameterType="PT-MODE" Text="Tastenfunktion" Value="0" />
              <Parameter Id="P-SUB" Name="BtnCmd" ParameterType="PT-MODE" Text="Schaltbefehl" Value="1" />
            </Parameters>
            <ParameterRefs>
              <ParameterRef Id="PR-RO" RefId="P-RO" />
              <ParameterRef Id="PR-BTN" RefId="P-BTN" />
              <ParameterRef Id="PR-SUB" RefId="P-SUB" />
            </ParameterRefs>
            <ComObjectTable />
          </Static>
          <Dynamic>
            <Channel Id="CH-1" Text="Taste 1">
              <ParameterBlock Id="PB-WRAP-1" Name="pb_layout_1">
                <ParameterRefRef RefId="PR-RO" />
                <choose ParamRefId="PR-BTN">
                  <when test="1">
                    <ParameterRefRef RefId="PR-SUB" />
                  </when>
                </choose>
                <ParameterRefRef RefId="PR-BTN" />
              </ParameterBlock>
            </Channel>
            <Channel Id="CH-2" Text="Taste 2">
              <ParameterBlock Id="PB-WRAP-2" Text="">
                <ParameterRefRef RefId="PR-BTN" />
                <choose ParamRefId="PR-BTN">
                  <when test="1">
                    <ParameterRefRef RefId="PR-SUB" />
                  </when>
                </choose>
              </ParameterBlock>
            </Channel>
          </Dynamic>
        </ApplicationProgram>
      </ApplicationPrograms>
    </Manufacturer>
  </ManufacturerData>
</KNX>`;

  const res = await parseKnxprodBuffer(new TextEncoder().encode(xml), 'GT2_Wrapper.xml');
  const item = res.items[0];
  assert.ok(item);

  const roParam = item.defaultParameters.find((p) => p.name === 'FirmwareInfo');
  assert.ok(roParam);
  assert.equal(roParam.readOnly, true);
  // Wrapper pb_layout_1 must NOT pollute menuPath!
  assert.deepEqual(roParam.menuPath, ['Taste 1']);

  const btns = item.defaultParameters.filter((p) => p.name === 'BtnFunc');
  const subs = item.defaultParameters.filter((p) => p.name === 'BtnCmd');
  assert.equal(btns.length, 2);
  assert.equal(subs.length, 2);
  // CH-1 forward <choose> bound to btns[0]; CH-2 deduplicated <choose> bound to btns[1]!
  assert.equal(subs[0].visibleWhen?.[0]?.paramId, btns[0].id);
  assert.equal(subs[1].visibleWhen?.[0]?.paramId, btns[1].id);
  assert.notEqual(btns[0].id, btns[1].id);
  assert.deepEqual(subs[1].menuPath, ['Taste 2']);
});

