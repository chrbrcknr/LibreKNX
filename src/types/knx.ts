export type WorkspaceTab =
  | 'projects'
  | 'buildings'
  | 'topology'
  | 'parameters'
  | 'groupAddresses'
  | 'busMonitor';

export type Language = 'de' | 'en';

export type DptCode =
  | '1.001' // Schaltbefehl (Ein/Aus)
  | '1.008' // Auf/Ab
  | '1.010' // Start/Stopp
  | '3.007' // Dimmen (relativ)
  | '5.001' // Prozentwert (0-100%)
  | '5.010' // Zählwert (0-255)
  | '9.001' // Temperatur (°C)
  | '9.004' // Beleuchtungsstärke (Lux)
  | '14.056' // Wirkleistung (W)
  | '16.001'; // Zeichenkette (ASCII)

export interface ComObjectFlags {
  C: boolean; // Kommunikation (K)
  R: boolean; // Lesen (L)
  W: boolean; // Schreiben (S)
  T: boolean; // Übertragen (Ü)
  U: boolean; // Aktualisieren (A)
  I: boolean; // Initialisieren (I)
}

export interface ParamCondition {
  paramId: string;
  test: string;
  siblingTests?: string[];
}

export interface ComObject {
  id: string;
  number: number;
  name: string;
  functionText: string;
  objectSize: string; // e.g. '1 Bit', '1 Byte', '2 Byte'
  dpt: DptCode;
  flags: ComObjectFlags;
  groupAddressIds: string[]; // IDs of linked GroupAddresses
  sendingGroupAddressId?: string;
  section?: string;
  subSection?: string;
  visibleWhen?: ParamCondition[];
}

export interface DeviceParameter {
  id: string;
  name: string;
  label: string;
  type: 'select' | 'number' | 'boolean' | 'text';
  value: string | number | boolean;
  defaultValue?: string | number | boolean;
  unit?: string;
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
  uiHint?: 'dropdown' | 'radio' | 'checkbox' | 'slider';
  separatorInfo?: string;
  section?: string;
  subSection?: string;
  menuPath?: string[];
  readOnly?: boolean;
  visibleWhen?: ParamCondition[];
}

export interface DeviceProgrammingStatus {
  Adr: boolean; // Physikalische Adresse programmiert
  Prg: boolean; // Applikationsprogramm geladen
  Par: boolean; // Parameter aktuell
  Grp: boolean; // Gruppenadressen aktuell
  Cfg: boolean; // Konfiguration aktuell
}

export interface KnxMemorySegmentSpec {
  id: string;
  name?: string;
  size: number;
  offset: number;
  address?: number;
  loadStateMachine?: number;
  isRelative: boolean;
  initialDataHex?: string;
}

export interface KnxParameterMemoryRef {
  paramId: string;
  codeSegmentId: string;
  offset: number;
  bitOffset: number;
  bitSize: number;
  signed?: boolean;
}

export interface KnxTableLayoutSpec {
  codeSegmentId?: string;
  offset: number;
  maxEntries?: number;
}

export interface KnxComObjectMemorySpec {
  number: number;
  objectSizeBits: number;
  priority: number;
  flagsByte: number;
}

export interface KnxLoadStepSpec {
  type: 'Unload' | 'Load' | 'RelSegment' | 'WriteRelMem' | 'WriteProp' | 'LoadCompleted' | 'Restart';
  lsmIdx: number;
  size?: number;
  address?: number;
  objType?: number;
  propId?: number;
  dataHex?: string;
}

export interface KnxMemoryMap {
  maskVersion?: string;
  applicationId?: string;
  applicationNumber?: number;
  applicationVersion?: number;
  manufacturerCode?: number;
  segments: KnxMemorySegmentSpec[];
  addressTable?: KnxTableLayoutSpec;
  associationTable?: KnxTableLayoutSpec;
  comObjectTable?: KnxTableLayoutSpec;
  comObjectSpecs: KnxComObjectMemorySpec[];
  parameterRefs: KnxParameterMemoryRef[];
  loadProcedures: KnxLoadStepSpec[];
}

export interface KnxDevice {
  id: string;
  name: string;
  manufacturer: string;
  orderNumber: string;
  description: string;
  areaAddress: number; // e.g. 1
  lineAddress: number; // e.g. 1
  deviceAddress: number; // e.g. 4 => 1.1.4
  medium: 'TP' | 'IP' | 'RF';
  roomId?: string;
  isPowerSupply?: boolean;
  isCoupler?: boolean;
  comObjects: ComObject[];
  parameters: DeviceParameter[];
  programming: DeviceProgrammingStatus;
  memoryMap?: KnxMemoryMap;
  lastModified: string;
}

export interface KnxLine {
  id: string;
  address: number; // 0..15
  name: string;
  medium: 'TP' | 'IP' | 'RF';
  areaId: string;
}

export interface KnxArea {
  id: string;
  address: number; // 0..15
  name: string;
}

export interface BuildingSpace {
  id: string;
  name: string;
  type: 'Building' | 'BuildingPart' | 'Floor' | 'Room' | 'DistributionBoard';
  parentId: string | null;
  number?: string;
}

export interface GroupAddress {
  id: string;
  main: number; // 0..31
  middle: number; // 0..7
  sub: number; // 0..255
  address: string; // "1/2/3"
  name: string;
  dpt: DptCode;
  description: string;
  central?: boolean;
  unfiltered?: boolean;
}

export interface GroupRange {
  id: string;
  level: 'main' | 'middle';
  start: number;
  end: number;
  mainNumber: number;
  middleNumber?: number;
  name: string;
}

export interface KnxTelegram {
  id: string;
  timestamp: string;
  sequence: number;
  service: 'L_Data.ind' | 'L_Data.req' | 'L_Data.con';
  priority: 'System' | 'Alarm' | 'High' | 'Low';
  sourceAddress: string;
  sourceName: string;
  destinationAddress: string;
  destinationName: string;
  apci: 'GroupValueWrite' | 'GroupValueRead' | 'GroupValueResponse';
  dpt: DptCode;
  rawHex: string;
  decodedValue: string;
  cemiFrame: string;
}

export interface KnxProject {
  id: string;
  name: string;
  projectNumber: string;
  etsVersion: string;
  groupAddressStyle: 'ThreeLevel' | 'TwoLevel';
  comment: string;
  lastModified: string;
  sourceFormat: 'demo' | 'knxproj' | 'xml';
  areas: KnxArea[];
  lines: KnxLine[];
  devices: KnxDevice[];
  spaces: BuildingSpace[];
  groupRanges: GroupRange[];
  groupAddresses: GroupAddress[];
}

export interface CatalogItem {
  id: string;
  manufacturer: string;
  name: string;
  orderNumber: string;
  category: 'Schaltaktor' | 'Dimmaktor' | 'Jalousieaktor' | 'Tastsensor' | 'Präsenzmelder' | 'Systemgerät' | 'Heizungsaktor';
  medium: 'TP' | 'IP' | 'RF';
  description: string;
  defaultComObjects: Omit<ComObject, 'id' | 'groupAddressIds'>[];
  defaultParameters: DeviceParameter[];
  memoryMap?: KnxMemoryMap;
}

export interface KnxprojImportDiagnostics {
  etsSchemaVersion: string;
  projectGuid: string;
  xmlFilesFound: string[];
  areasImported: number;
  linesImported: number;
  devicesImported: number;
  groupAddressesImported: number;
  spacesImported: number;
  linksImported: number;
  warnings: string[];
}

export type KnxIpInterfaceMode = 'tunneling' | 'routing' | 'knxd' | 'virtual' | 'simulator';

export interface KnxIpInterfaceConfig {
  mode: KnxIpInterfaceMode;
  label: string;
  host: string;
  port: number;
  localPhysicalAddress: string;
  tunnelClientRange: string;
  knxdUrl: string;
  bridgeWsUrl: string;
  projectDeviceId?: string;
  updatedAt: string;
}

export interface KnxBusRecoveredAssociation {
  tsap: number;
  asap: number;
  groupAddress?: string;
}

export interface KnxBusDeviceInfo {
  physicalAddress: string;
  reachable: boolean;
  maskVersion?: string;
  manufacturerId?: string;
  serialNumberHex?: string;
  hardwareTypeHex?: string;
  loadStates?: {
    addressTable?: number;
    associationTable?: number;
    applicationProgram?: number;
  };
  addressTableAddress?: number;
  associationTableAddress?: number;
  recoveredGroupAddresses?: string[];
  recoveredAssociations?: KnxBusRecoveredAssociation[];
  recoveredProductName?: string;
  hasOpenKnxOfm?: boolean;
  error?: string;
}

export interface KnxBusProgramStepResult {
  order: number;
  service: string;
  detail: string;
  ok: boolean;
  responseHex?: string;
}

export interface KnxBusProgramResult {
  ok: boolean;
  simulated?: boolean;
  physicalAddress: string;
  mode: 'full' | 'partial' | 'pa-only' | 'verify';
  updatedProgramming: Partial<DeviceProgrammingStatus>;
  deviceInfo?: KnxBusDeviceInfo;
  steps: KnxBusProgramStepResult[];
  summary: string;
}

export interface KnxBusScanEntry extends KnxBusDeviceInfo {
  manufacturerName?: string;
  maskLabel?: string;
  matchingProjectDeviceId?: string;
  matchingProjectDeviceName?: string;
  status: 'matched' | 'mismatch' | 'new';
}

export interface KnxBusMemoryReadResult {
  physicalAddress: string;
  address: number;
  length: number;
  dataHex: string;
  bytes: number[];
  error?: string;
}

export interface KnxOpenKnxFileTransferInfo {
  supported: boolean;
  versionHex?: string;
  versionString?: string;
  listing?: string[];
  error?: string;
}

export interface KnxVirtualBusDeviceSummary {
  id: string;
  physicalAddress: string;
  name: string;
  manufacturerId: string;
  manufacturerName: string;
  maskVersion: string;
  serialNumberHex: string;
  programmingMode: boolean;
  groupAddresses: string[];
  hasOpenKnxOfm: boolean;
}
