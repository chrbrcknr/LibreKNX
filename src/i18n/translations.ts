import { Language } from '../types/knx';

export const UI_TEXT: Record<
  Language,
  {
    tabs: {
      projects: string;
      buildings: string;
      topology: string;
      parameters: string;
      groupAddresses: string;
      busMonitor: string;
    };
    actions: {
      etsImport: string;
      exportKnxproj: string;
      exportEsf: string;
      linuxGuide: string;
      addDevice: string;
      programDevice: string;
      addGroupAddress: string;
      sendTelegram: string;
      clearLog: string;
      ipInterface: string;
    };
    labels: {
      devices: string;
      groupAddresses: string;
      areas: string;
      lines: string;
      properties: string;
      comObjects: string;
      parameters: string;
      history: string;
      searchPlaceholder: string;
      noDeviceSelected: string;
    };
  }
> = {
  de: {
    tabs: {
      projects: 'Projekte',
      buildings: 'Gebäude',
      topology: 'Topologie',
      parameters: 'Parameter',
      groupAddresses: 'Gruppenadressen',
      busMonitor: 'Bus-Monitor',
    },
    actions: {
      etsImport: 'ETS Import',
      exportKnxproj: '.knxproj Export',
      exportEsf: '.esf Export',
      linuxGuide: 'Linux & HACS',
      addDevice: 'Gerät aus Katalog',
      programDevice: 'Programmieren',
      addGroupAddress: 'Neue Gruppenadresse',
      sendTelegram: 'Telegramm senden',
      clearLog: 'Verlauf leeren',
      ipInterface: 'IP-Interface',
    },
    labels: {
      devices: 'Geräte',
      groupAddresses: 'Gruppenadressen',
      areas: 'Bereiche',
      lines: 'Linien',
      properties: 'Eigenschaften',
      comObjects: 'Kommunikationsobjekte',
      parameters: 'Parameter',
      history: 'Historie',
      searchPlaceholder: 'Adresse, Gerät, Name...',
      noDeviceSelected: 'Gerät oder Gruppenadresse auswählen, um Kommunikationsobjekte und Parameter zu bearbeiten.',
    },
  },
  en: {
    tabs: {
      projects: 'Projects',
      buildings: 'Buildings',
      topology: 'Topology',
      parameters: 'Parameters',
      groupAddresses: 'Group Addresses',
      busMonitor: 'Bus Monitor',
    },
    actions: {
      etsImport: 'ETS Import',
      exportKnxproj: '.knxproj Export',
      exportEsf: '.esf Export',
      linuxGuide: 'Linux & HACS',
      addDevice: 'Add from Catalog',
      programDevice: 'Download',
      addGroupAddress: 'New Group Address',
      sendTelegram: 'Send Telegram',
      clearLog: 'Clear Log',
      ipInterface: 'IP Interface',
    },
    labels: {
      devices: 'Devices',
      groupAddresses: 'Group Addresses',
      areas: 'Areas',
      lines: 'Lines',
      properties: 'Properties',
      comObjects: 'Communication Objects',
      parameters: 'Parameters',
      history: 'History',
      searchPlaceholder: 'Search by address, device, or name...',
      noDeviceSelected: 'Select a device or group address to inspect communication objects and parameters.',
    },
  },
};
