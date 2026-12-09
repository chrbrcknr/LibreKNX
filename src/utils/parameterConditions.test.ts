import test from 'node:test';
import assert from 'node:assert/strict';
import { CatalogItem, KnxDevice } from '../types/knx';
import {
  applyCatalogProductToDevice,
  buildClusterParameterTree,
  describeConditions,
  evaluateEtsWhenTest,
  findFunctionSuggestions,
  getVisibleComObjects,
  getVisibleParameters,
  instantiateCatalogDevice,
  isGenericDeviceName,
} from './parameterConditions';
import { ComObject, DeviceParameter } from '../types/knx';

test('evaluateEtsWhenTest supports equality, space-separated lists, inequalities, and default branches', () => {
  assert.equal(evaluateEtsWhenTest('1', '1'), true);
  assert.equal(evaluateEtsWhenTest('2', '1 2 3'), true);
  assert.equal(evaluateEtsWhenTest('4', '1 2 3'), false);
  assert.equal(evaluateEtsWhenTest('0', '!=0'), false);
  assert.equal(evaluateEtsWhenTest('3', '!=0'), true);
  assert.equal(evaluateEtsWhenTest('5', '>2'), true);
  assert.equal(evaluateEtsWhenTest('2', '>=2'), true);
  assert.equal(evaluateEtsWhenTest('2', '<2'), false);
  assert.equal(evaluateEtsWhenTest('9', '__DEFAULT__', ['1', '2']), true);
  assert.equal(evaluateEtsWhenTest('1', '__DEFAULT__', ['1', '2']), false);
});

test('instantiateCatalogDevice remaps visibleWhen paramIds so dynamic parameters & KOs toggle live', () => {
  const item: CatalogItem = {
    id: 'CAT-GT2',
    manufacturer: 'MDT technologies',
    name: 'Glastaster II Smart',
    orderNumber: 'BE-GT2TW.01',
    category: 'Tastsensor',
    medium: 'TP',
    description: 'Glastaster',
    defaultParameters: [
      {
        id: 'PR-T1-FUNC',
        name: 'Taste1_Funktion',
        label: 'Taste 1: Funktion',
        type: 'select',
        value: '0',
        section: 'Taste 1',
        options: [
          { value: '0', label: 'nicht aktiv' },
          { value: '1', label: 'Schalten' },
          { value: '2', label: 'Jalousie' },
        ],
      },
      {
        id: 'PR-T1-SWITCH',
        name: 'Taste1_Schaltbefehl',
        label: 'Taste 1: Schaltbefehl',
        type: 'select',
        value: '1',
        section: 'Taste 1',
        options: [
          { value: '1', label: 'Ein' },
          { value: '2', label: 'Umschalten' },
        ],
        visibleWhen: [{ paramId: 'PR-T1-FUNC', test: '1' }],
      },
    ],
    defaultComObjects: [
      {
        number: 0,
        name: 'Taste 1: Schalten',
        functionText: 'Ein/Aus',
        objectSize: '1 Bit',
        dpt: '1.001',
        flags: { C: true, R: false, W: false, T: true, U: false, I: false },
        visibleWhen: [{ paramId: 'PR-T1-FUNC', test: '1' }],
      },
      {
        number: 1,
        name: 'Taste 1: Auf/Ab',
        functionText: 'Jalousie',
        objectSize: '1 Bit',
        dpt: '1.008',
        flags: { C: true, R: false, W: false, T: true, U: false, I: false },
        visibleWhen: [{ paramId: 'PR-T1-FUNC', test: '2' }],
      },
    ],
  };

  const dev = instantiateCatalogDevice(item, 'D-GT2', 1, 1, 15);
  assert.equal(dev.parameters[0].id, 'D-GT2-P-0');
  assert.equal(dev.parameters[1].visibleWhen?.[0].paramId, 'D-GT2-P-0');

  // Initially Taste 1 is inactive ('0'): only selector visible, 0 active KOs
  assert.equal(getVisibleParameters(dev.parameters).length, 1);
  assert.equal(getVisibleComObjects(dev.comObjects, dev.parameters).length, 0);

  // Switch Taste 1 to '1' (Schalten) -> Schaltbefehl param + KO 0 appear
  const switchMode = dev.parameters.map((p, i) => (i === 0 ? { ...p, value: '1' } : p));
  assert.equal(getVisibleParameters(switchMode).length, 2);
  const visCosSwitch = getVisibleComObjects(dev.comObjects, switchMode);
  assert.equal(visCosSwitch.length, 1);
  assert.equal(visCosSwitch[0].name, 'Taste 1: Schalten');

  // Switch Taste 1 to '2' (Jalousie) -> KO 1 appears instead
  const blindMode = dev.parameters.map((p, i) => (i === 0 ? { ...p, value: '2' } : p));
  const visCosBlind = getVisibleComObjects(dev.comObjects, blindMode);
  assert.equal(visCosBlind.length, 1);
  assert.equal(visCosBlind[0].dpt, '1.008');
});

test('describeConditions formats readable German condition chains and buildClusterParameterTree orders parent -> child -> grandchild', () => {
  const params: DeviceParameter[] = [
    {
      id: 'P-MODE',
      name: 'Mode',
      label: 'Taste 1: Funktion',
      type: 'select',
      value: '2',
      section: 'Taste 1',
      options: [
        { value: '1', label: 'Schalten' },
        { value: '2', label: 'Dimmen' },
      ],
    },
    {
      id: 'P-OTHER',
      name: 'Other',
      label: 'Status-LED aktivieren',
      type: 'boolean',
      value: true,
      section: 'Taste 1',
    },
    {
      id: 'P-GRANDCHILD',
      name: 'DimStep',
      label: 'Schrittweite',
      type: 'number',
      value: 10,
      unit: '%',
      section: 'Taste 1',
      visibleWhen: [
        { paramId: 'P-MODE', test: '2' },
        { paramId: 'P-CHILD', test: '1' },
      ],
    },
    {
      id: 'P-CHILD',
      name: 'DimDir',
      label: 'Dimmart',
      type: 'select',
      value: '1',
      section: 'Taste 1',
      options: [
        { value: '0', label: 'Relativ' },
        { value: '1', label: 'Schrittweise' },
      ],
      visibleWhen: [{ paramId: 'P-MODE', test: '2' }],
    },
  ];

  const comObjects: ComObject[] = [
    {
      id: 'CO-1',
      number: 1,
      name: 'Taste 1: Dimmen',
      functionText: 'Heller / Dunkler',
      objectSize: '4 Bit',
      dpt: '3.007',
      flags: { C: true, R: false, W: false, T: true, U: false, I: false },
      groupAddressIds: [],
      section: 'Taste 1',
      visibleWhen: [{ paramId: 'P-MODE', test: '2' }],
    },
  ];

  const paramById = new Map(params.map((p) => [p.id, p]));
  assert.equal(
    describeConditions([{ paramId: 'P-MODE', test: '2' }], paramById),
    'Taste 1: Funktion = Dimmen'
  );
  assert.equal(
    describeConditions([{ paramId: 'P-OTHER', test: '1' }], paramById),
    'Status-LED aktivieren = Ein'
  );

  const visibleParams = getVisibleParameters(params);
  const visibleCos = getVisibleComObjects(comObjects, params);
  const tree = buildClusterParameterTree(visibleParams, params, visibleCos, comObjects);

  assert.deepEqual(
    tree.map((n) => ({ id: n.param.id, depth: n.depth })),
    [
      { id: 'P-MODE', depth: 0 },
      { id: 'P-CHILD', depth: 1 },
      { id: 'P-GRANDCHILD', depth: 2 },
      { id: 'P-OTHER', depth: 0 },
    ]
  );

  assert.equal(tree[0].activeDependentParamCount, 2);
  assert.equal(tree[0].activeDependentCoCount, 1);
  assert.equal(tree[1].conditionText, 'Taste 1: Funktion = Dimmen');
  assert.equal(tree[2].conditionText, 'Dimmart = Schrittweise');
});

test('findFunctionSuggestions discovers inactive button modes like Rollladen and nested Farbsteuerung with activation steps', () => {
  const params: DeviceParameter[] = [
    {
      id: 'P-TP12',
      name: 'Tp12Mode',
      label: 'Tastenpaar 1/2: Funktion',
      type: 'select',
      value: '0',
      section: 'Bedienen / Anzeige',
      subSection: 'Tastenfunktionen · Tastenpaar 1/2',
      menuPath: ['Bedienen / Anzeige', 'Tastenfunktionen', 'Tastenpaar 1/2'],
      options: [
        { value: '0', label: 'nicht aktiv' },
        { value: '1', label: 'Schalten (Licht)' },
        { value: '2', label: 'Jalousie / Rollladen' },
        { value: '3', label: 'Farbsteuerung (RGB / HSV)' },
      ],
    },
    {
      id: 'P-TP12-LAMELLE',
      name: 'Tp12Slat',
      label: 'Lamellenverstellung bei Kurzzeit',
      type: 'boolean',
      value: true,
      section: 'Bedienen / Anzeige',
      subSection: 'Tastenfunktionen · Tastenpaar 1/2',
      menuPath: ['Bedienen / Anzeige', 'Tastenfunktionen', 'Tastenpaar 1/2'],
      visibleWhen: [{ paramId: 'P-TP12', test: '2' }],
    },
    {
      id: 'P-TP12-KELVIN',
      name: 'Tp12Kelvin',
      label: 'Tunable White Farbtemperatur (K)',
      type: 'number',
      value: 3000,
      section: 'Bedienen / Anzeige',
      subSection: 'Tastenfunktionen · Tastenpaar 1/2',
      menuPath: ['Bedienen / Anzeige', 'Tastenfunktionen', 'Tastenpaar 1/2'],
      visibleWhen: [{ paramId: 'P-TP12', test: '3' }],
    },
  ];
  const cos: ComObject[] = [
    {
      id: 'CO-BLIND',
      number: 1,
      name: 'Tastenpaar 1/2: Auf/Ab',
      functionText: 'Rollladen',
      objectSize: '1 Bit',
      dpt: '1.008',
      flags: { C: true, R: false, W: false, T: true, U: false, I: false },
      groupAddressIds: [],
      visibleWhen: [{ paramId: 'P-TP12', test: '2' }],
    },
  ];

  const blindSuggs = findFunctionSuggestions(params, cos, 'Rollladen');
  assert.ok(blindSuggs.length >= 1);
  assert.equal(blindSuggs[0].isCurrentlyActive, false);
  assert.equal(blindSuggs[0].steps[0].paramId, 'P-TP12');
  assert.equal(blindSuggs[0].steps[0].targetValue, '2');
  assert.equal(blindSuggs[0].unlockedParamCount, 1);
  assert.equal(blindSuggs[0].unlockedCoCount, 1);
  assert.deepEqual(blindSuggs[0].menuPath, [
    'Bedienen / Anzeige',
    'Tastenfunktionen',
    'Tastenpaar 1/2',
  ]);

  const colorSuggs = findFunctionSuggestions(params, cos, 'Farbsteuerung');
  assert.ok(colorSuggs.length >= 1);
  assert.equal(colorSuggs[0].steps[0].targetValue, '3');

  const kelvinSuggs = findFunctionSuggestions(params, cos, 'Farbtemperatur');
  assert.ok(kelvinSuggs.some((s) => s.title === 'Tunable White Farbtemperatur (K)' && s.steps[0].targetValue === '3'));
});

test('applyCatalogProductToDevice binds .knxprod parameters & KOs onto an existing topology device while preserving PA, room, custom name, and GA links', () => {
  const busScannedDevice: KnxDevice = {
    id: 'D-SCAN-1-1-4',
    name: 'MDT technologies (1.1.4)',
    manufacturer: 'MDT technologies',
    orderNumber: 'MV-0705',
    description: 'Maske 0705',
    areaAddress: 1,
    lineAddress: 1,
    deviceAddress: 4,
    medium: 'TP',
    roomId: 'SP-FLUR',
    lastModified: '2026-12-09',
    programming: { Adr: true, Prg: true, Par: true, Grp: true, Cfg: true },
    parameters: [],
    comObjects: [
      {
        id: 'CO-OLD-0',
        number: 0,
        name: 'KO 0',
        functionText: 'Wiederhergestellt',
        objectSize: '1 Bit',
        dpt: '1.001',
        flags: { C: true, R: false, W: false, T: true, U: false, I: false },
        groupAddressIds: ['GA-1-0-1'],
        sendingGroupAddressId: 'GA-1-0-1',
      },
      {
        id: 'CO-OLD-99',
        number: 99,
        name: 'KO 99 (Extra)',
        functionText: 'Zusatzobjekt',
        objectSize: '1 Bit',
        dpt: '1.001',
        flags: { C: true, R: false, W: true, T: false, U: false, I: false },
        groupAddressIds: ['GA-9-0-1'],
      },
    ],
  };

  assert.equal(isGenericDeviceName(busScannedDevice), true);

  const knxprodCatalogItem: CatalogItem = {
    id: 'CAT-MDT-GT2',
    manufacturer: 'MDT technologies',
    name: 'BE-GT2TW.01 Glastaster II Smart',
    orderNumber: 'BE-GT2TW.01',
    category: 'Tastsensor',
    medium: 'TP',
    description: 'MDT Glastaster II Smart mit Temperatursensor',
    defaultParameters: [
      {
        id: 'PR-1',
        name: 'Taste1_Funktion',
        label: 'Taste 1: Funktion',
        type: 'select',
        value: '1',
        defaultValue: '0',
        section: 'Tasten',
        options: [
          { value: '0', label: 'nicht aktiv' },
          { value: '1', label: 'Schalten' },
        ],
      },
      {
        id: 'PR-2',
        name: 'Taste1_Schaltbefehl',
        label: 'Taste 1: Schaltbefehl',
        type: 'select',
        value: '1',
        section: 'Tasten',
        options: [
          { value: '1', label: 'Ein' },
          { value: '2', label: 'Umschalten' },
        ],
        visibleWhen: [{ paramId: 'PR-1', test: '1' }],
      },
    ],
    defaultComObjects: [
      {
        number: 0,
        name: 'Taste 1: Schalten',
        functionText: 'Ein/Aus',
        objectSize: '1 Bit',
        dpt: '1.001',
        flags: { C: true, R: false, W: false, T: true, U: false, I: false },
        visibleWhen: [{ paramId: 'PR-1', test: '1' }],
      },
    ],
  };

  const bound = applyCatalogProductToDevice(busScannedDevice, knxprodCatalogItem);
  assert.equal(bound.id, 'D-SCAN-1-1-4');
  assert.equal(bound.areaAddress, 1);
  assert.equal(bound.lineAddress, 1);
  assert.equal(bound.deviceAddress, 4);
  assert.equal(bound.roomId, 'SP-FLUR');
  // Generic bus-scan name gets upgraded to catalog product name automatically
  assert.equal(bound.name, 'BE-GT2TW.01 Glastaster II Smart');
  assert.equal(bound.orderNumber, 'BE-GT2TW.01');
  assert.equal(bound.parameters.length, 2);
  assert.equal(bound.parameters[1].visibleWhen?.[0].paramId, 'D-SCAN-1-1-4-P-0');
  // GA link on CO #0 preserved + enriched with real label, unmatched linked CO #99 kept safe
  assert.equal(bound.comObjects[0].name, 'Taste 1: Schalten');
  assert.deepEqual(bound.comObjects[0].groupAddressIds, ['GA-1-0-1']);
  assert.equal(bound.comObjects[0].sendingGroupAddressId, 'GA-1-0-1');
  assert.equal(bound.comObjects.length, 2);
  assert.deepEqual(bound.comObjects[1].groupAddressIds, ['GA-9-0-1']);

  // Custom non-generic device name is preserved when replaceName is omitted
  const namedDevice: KnxDevice = {
    ...busScannedDevice,
    name: 'Taster Flur EG Haustür',
    parameters: [
      { id: 'OLD-P1', name: 'Taste1_Funktion', label: 'Taste 1: Funktion', type: 'text', value: '0' },
    ],
  };
  assert.equal(isGenericDeviceName(namedDevice), false);
  const boundNamed = applyCatalogProductToDevice(namedDevice, knxprodCatalogItem);
  assert.equal(boundNamed.name, 'Taster Flur EG Haustür');
  assert.equal(boundNamed.parameters[0].value, '0');
});

