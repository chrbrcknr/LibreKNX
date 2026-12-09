import {
  CatalogItem,
  DeviceParameter,
  KnxDevice,
  KnxProject,
  KnxTelegram,
} from '../types/knx';
import {
  buildCemiFrame,
  checkDptCompatibility,
  encodeDptValue,
  formatPhysicalAddress,
} from './knxDpt';
import { getVisibleComObjects, getVisibleParameters } from './parameterConditions';

export interface ParameterValidationIssue {
  parameterId?: string;
  severity: 'error' | 'warning';
  message: string;
}

export interface CommissioningStep {
  order: number;
  service: string;
  description: string;
  targetAddress: string;
  cemiHex: string;
  apci: string;
}

export interface CommissioningPlan {
  deviceId: string;
  physicalAddress: string;
  mode: 'full' | 'partial';
  parameterImageHex: string;
  parameterCount: number;
  linkedComObjectCount: number;
  steps: CommissioningStep[];
  linuxKnxdScript: string;
  homeAssistantServiceYaml: string;
  generatedTelegrams: KnxTelegram[];
}

/**
 * Validates all parameters, physical address uniqueness, and active communication objects
 * of a KNX device before parameterization / download.
 */
export function validateDeviceParameters(
  device: KnxDevice,
  project?: KnxProject
): ParameterValidationIssue[] {
  const issues: ParameterValidationIssue[] = [];
  const physAddr = formatPhysicalAddress(
    device.areaAddress,
    device.lineAddress,
    device.deviceAddress
  );

  // 1. Check physical address collisions inside project
  if (project) {
    const duplicate = project.devices.find(
      (d) =>
        d.id !== device.id &&
        d.areaAddress === device.areaAddress &&
        d.lineAddress === device.lineAddress &&
        d.deviceAddress === device.deviceAddress
    );
    if (duplicate) {
      issues.push({
        severity: 'error',
        message: `Physikalische Adresse ${physAddr} wird bereits von „${duplicate.name}“ belegt.`,
      });
    }
  }

  // 2. Validate every active parameter against type, bounds, and allowed options
  const visibleParameters = getVisibleParameters(device.parameters);
  for (const param of visibleParameters) {
    if (param.type === 'number') {
      const num = Number(param.value);
      if (Number.isNaN(num) || String(param.value).trim() === '') {
        issues.push({
          parameterId: param.id,
          severity: 'error',
          message: `Parameter „${param.label}“ benötigt einen gültigen Zahlenwert.`,
        });
        continue;
      }
      if (param.min !== undefined && num < param.min) {
        issues.push({
          parameterId: param.id,
          severity: 'error',
          message: `Parameter „${param.label}“ liegt unter dem Minimum (${param.min}${param.unit ? ` ${param.unit}` : ''}).`,
        });
      }
      if (param.max !== undefined && num > param.max) {
        issues.push({
          parameterId: param.id,
          severity: 'error',
          message: `Parameter „${param.label}“ überschreitet das Maximum (${param.max}${param.unit ? ` ${param.unit}` : ''}).`,
        });
      }
    } else if (param.type === 'select' && param.options && param.options.length > 0) {
      const valStr = String(param.value);
      const valid = param.options.some((opt) => opt.value === valStr);
      if (!valid) {
        issues.push({
          parameterId: param.id,
          severity: 'error',
          message: `Parameter „${param.label}“ enthält einen ungültigen Auswahlwert („${valStr}“).`,
        });
      }
    }
  }

  // 3. Warn if a communication object is active (Transmit or Write) without any linked GA
  const visibleComObjects = getVisibleComObjects(device.comObjects, device.parameters);
  const activeUnlinked = visibleComObjects.filter(
    (co) => co.flags.C && (co.flags.T || co.flags.W) && co.groupAddressIds.length === 0
  );
  if (activeUnlinked.length > 0 && !device.isPowerSupply && !device.isCoupler) {
    issues.push({
      severity: 'warning',
      message: `${activeUnlinked.length} Kommunikationsobjekt${activeUnlinked.length === 1 ? '' : 'e'} aktiv ohne verknüpfte Gruppenadresse.`,
    });
  }

  // 4. Warn if an existing link (e.g. from external .knxproj import) has mismatched DPTs
  if (project) {
    for (const co of visibleComObjects) {
      for (const gaId of co.groupAddressIds) {
        const ga = project.groupAddresses.find((g) => g.id === gaId);
        if (!ga) continue;
        const compat = checkDptCompatibility(co.dpt, ga.dpt, co.objectSize, ga.address);
        if (!compat.compatible && compat.reason) {
          issues.push({
            severity: 'warning',
            message: `KO ${co.number} (${co.name}): ${compat.reason}`,
          });
        }
      }
    }
  }

  return issues;
}

/**
 * Serializes device parameters into a deterministic KNX EEPROM parameter image (hex bytes).
 */
export function serializeParametersToHexImage(parameters: DeviceParameter[]): string {
  if (parameters.length === 0) return '00 00';
  const bytes: number[] = [];

  for (const param of parameters) {
    if (param.type === 'boolean') {
      bytes.push(param.value ? 0x01 : 0x00);
    } else if (param.type === 'number') {
      const val = Math.max(0, Math.round(Number(param.value) || 0));
      bytes.push((val >> 8) & 0xff, val & 0xff);
    } else if (param.type === 'select') {
      const idx = param.options?.findIndex((o) => o.value === String(param.value)) ?? -1;
      const numericOpt = Number(param.value);
      const byteVal = Number.isFinite(numericOpt) && String(param.value).trim() !== ''
        ? numericOpt & 0xff
        : Math.max(0, idx) & 0xff;
      bytes.push(byteVal);
    } else {
      const text = String(param.value).slice(0, 8);
      for (let i = 0; i < text.length; i++) {
        bytes.push(text.charCodeAt(i) & 0xff);
      }
      bytes.push(0x00);
    }
  }

  // Simple 8-bit XOR checksum byte at end
  const checksum = bytes.reduce((acc, b) => acc ^ b, 0x5a) & 0xff;
  bytes.push(checksum);

  return bytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
}

/**
 * Generates an ETS-style KNX commissioning / download plan with CEMI management frames,
 * Linux knxd / knxtool CLI commands, Home Assistant knx.send payload, and Bus Monitor telegrams.
 */
export function generateCommissioningPlan(
  device: KnxDevice,
  project: KnxProject,
  mode: 'full' | 'partial',
  startingSequence = 1,
  ipInterface?: import('../types/knx').KnxIpInterfaceConfig
): CommissioningPlan {
  const physAddr = formatPhysicalAddress(
    device.areaAddress,
    device.lineAddress,
    device.deviceAddress
  );
  const visibleParameters = getVisibleParameters(device.parameters);
  const visibleComObjects = getVisibleComObjects(device.comObjects, device.parameters);
  const paramImageHex = serializeParametersToHexImage(visibleParameters);
  const linkedComObjects = visibleComObjects.filter((co) => co.groupAddressIds.length > 0);
  const needsAddressWrite = mode === 'full' || !device.programming.Adr;

  const steps: CommissioningStep[] = [];
  let order = 1;

  steps.push({
    order: order++,
    service: 'M_Connect.req',
    description: `Verbindung zu ${physAddr} (${device.name}) aufbauen & Maskenversion prüfen`,
    targetAddress: physAddr,
    apci: 'A_DeviceDescriptor_Read',
    cemiHex: `29 00 B0 60 11 FE ${((device.areaAddress << 4) | device.lineAddress).toString(16).toUpperCase().padStart(2, '0')} ${device.deviceAddress.toString(16).toUpperCase().padStart(2, '0')} 01 03 00`,
  });

  if (needsAddressWrite) {
    steps.push({
      order: order++,
      service: 'A_IndividualAddress_Write',
      description: `Physikalische Adresse ${physAddr} zuweisen (Programmier-LED aktiv)`,
      targetAddress: physAddr,
      apci: 'A_IndividualAddress_Write',
      cemiHex: `29 00 BC E0 11 FE 00 00 03 00 C0 ${((device.areaAddress << 4) | device.lineAddress).toString(16).toUpperCase().padStart(2, '0')} ${device.deviceAddress.toString(16).toUpperCase().padStart(2, '0')}`,
    });
  }

  steps.push({
    order: order++,
    service: 'A_Memory_Write (Par)',
    description: `${visibleParameters.length} Geräteparameter in Applikationsspeicher (0x0100) schreiben`,
    targetAddress: physAddr,
    apci: 'A_Memory_Write',
    cemiHex: `29 00 B0 60 11 FE ${((device.areaAddress << 4) | device.lineAddress).toString(16).toUpperCase().padStart(2, '0')} ${device.deviceAddress.toString(16).toUpperCase().padStart(2, '0')} 06 42 84 01 00 ${paramImageHex.split(' ').slice(0, 4).join(' ')}`,
  });

  steps.push({
    order: order++,
    service: 'A_Memory_Write (Grp)',
    description: `Assoziationstabelle für ${linkedComObjects.length} verknüpfte KOs übertragen`,
    targetAddress: physAddr,
    apci: 'A_Memory_Write',
    cemiHex: `29 00 B0 60 11 FE ${((device.areaAddress << 4) | device.lineAddress).toString(16).toUpperCase().padStart(2, '0')} ${device.deviceAddress.toString(16).toUpperCase().padStart(2, '0')} 04 42 82 02 00`,
  });

  steps.push({
    order: order++,
    service: 'A_Restart.req',
    description: `Gerät ${physAddr} neu starten und Applikation aktivieren`,
    targetAddress: physAddr,
    apci: 'A_Restart',
    cemiHex: `29 00 B0 60 11 FE ${((device.areaAddress << 4) | device.lineAddress).toString(16).toUpperCase().padStart(2, '0')} ${device.deviceAddress.toString(16).toUpperCase().padStart(2, '0')} 01 03 80`,
  });

  // Build Linux knxd / knxtool verification & commissioning commands
  const linkedGas = linkedComObjects
    .flatMap((co) =>
      co.groupAddressIds.map((gaId) => ({
        co,
        ga: project.groupAddresses.find((g) => g.id === gaId),
      }))
    )
    .filter((entry): entry is { co: typeof linkedComObjects[number]; ga: NonNullable<typeof entry.ga> } => Boolean(entry.ga));

  const configuredKnxdUrl = ipInterface
    ? ipInterface.knxdUrl?.trim() ||
      (ipInterface.mode === 'tunneling'
        ? `ipt:${ipInterface.host}:${ipInterface.port}`
        : ipInterface.mode === 'routing'
        ? `iptn:${ipInterface.host}:${ipInterface.port}`
        : ipInterface.mode === 'knxd'
        ? `ip:${ipInterface.host}:${ipInterface.port}`
        : 'ip:localhost')
    : 'ip:localhost';
  const gatewayComment = ipInterface
    ? `# Schnittstelle: ${ipInterface.label} (${ipInterface.mode} · ${ipInterface.host}:${ipInterface.port} · PA ${ipInterface.localPhysicalAddress})`
    : `# Schnittstelle: ip:localhost (Standard knxd)`;

  const linuxLines = [
    `#!/usr/bin/env bash`,
    `# LibreKNX — Linux knxd Inbetriebnahme-Skript für ${device.name} (${physAddr})`,
    gatewayComment,
    `set -euo pipefail`,
    `KNXD_URL="${configuredKnxdUrl}"`,
    ``,
    `echo "1. Prüfe Erreichbarkeit / Maskenversion von ${physAddr}..."`,
    `knxtool mread "$KNXD_URL" ${physAddr} 0060 2 || true`,
  ];

  if (needsAddressWrite) {
    linuxLines.push(
      ``,
      `echo "2. Programmiertaste am Gerät drücken — schreibe physikalische Adresse ${physAddr}..."`,
      `knxtool writeaddress "$KNXD_URL" ${physAddr}`
    );
  }

  linuxLines.push(
    ``,
    `echo "3. Parameter-Image (${visibleParameters.length} Parameter): ${paramImageHex}"`,
    `# Hinweis: Herstellerspezifische EEPROM-Offsets hängen von der jeweiligen Applikation ab.`,
    `# Verknüpfte Gruppenadressen auf dem Bus testen:`
  );

  if (linkedGas.length > 0) {
    for (const { co, ga } of linkedGas.slice(0, 6)) {
      linuxLines.push(
        `knxtool groupread "$KNXD_URL" ${ga.address}  # ${co.name} (${ga.name}, DPT ${ga.dpt})`
      );
    }
  } else {
    linuxLines.push(`# Noch keine Gruppenadressen mit ${physAddr} verknüpft.`);
  }

  // Home Assistant service YAML
  const primaryGa = linkedGas[0]?.ga;
  const haLines = [
    `# Home Assistant Dienstaufruf / Automation (nutzt native knx-Integration / xknx)`,
    `service: knx.send`,
    `data:`,
    `  address: "${primaryGa?.address ?? '1/0/1'}"`,
    `  payload: ${primaryGa?.dpt === '5.001' ? '[128]' : '1'}`,
    `# Gerät: ${device.name} (${physAddr}) · Parameter-Prüfsumme: ${paramImageHex.split(' ').at(-1) ?? '00'}`,
  ];

  // Emit Bus Monitor trace telegrams for linked GAs or device status
  const now = new Date();
  const baseTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
  const generatedTelegrams: KnxTelegram[] = [];

  if (linkedGas.length > 0) {
    linkedGas.slice(0, 3).forEach(({ co, ga }, idx) => {
      const encoded = encodeDptValue(ga.dpt, ga.dpt === '9.001' ? 21.5 : 1);
      generatedTelegrams.push({
        id: `TEL-PROG-${Date.now().toString(36)}-${idx}`,
        timestamp: `${baseTime}.${String(120 + idx * 45).padStart(3, '0')}`,
        sequence: startingSequence + idx,
        service: 'L_Data.req',
        priority: 'Low',
        sourceAddress: physAddr,
        sourceName: `${device.name} (Inbetriebnahme)`,
        destinationAddress: ga.address,
        destinationName: `${ga.name} · ${co.name}`,
        apci: 'GroupValueRead',
        dpt: ga.dpt,
        rawHex: encoded.hex,
        decodedValue: `Download OK · ${co.name}`,
        cemiFrame: buildCemiFrame(physAddr, ga.address, 'GroupValueRead', encoded.hex),
      });
    });
  } else {
    const encoded = encodeDptValue('1.001', 1);
    generatedTelegrams.push({
      id: `TEL-PROG-${Date.now().toString(36)}`,
      timestamp: `${baseTime}.150`,
      sequence: startingSequence,
      service: 'L_Data.con',
      priority: 'System',
      sourceAddress: '1.1.254',
      sourceName: 'LibreKNX Programmer',
      destinationAddress: '0/0/1',
      destinationName: `Download ${physAddr} (${device.name})`,
      apci: 'GroupValueResponse',
      dpt: '1.001',
      rawHex: paramImageHex.split(' ').slice(0, 4).join(' '),
      decodedValue: `Programmierung ${mode === 'full' ? 'Voll' : 'Teil'} OK`,
      cemiFrame: steps[steps.length - 1].cemiHex,
    });
  }

  return {
    deviceId: device.id,
    physicalAddress: physAddr,
    mode,
    parameterImageHex: paramImageHex,
    parameterCount: visibleParameters.length,
    linkedComObjectCount: linkedComObjects.length,
    steps,
    linuxKnxdScript: linuxLines.join('\n'),
    homeAssistantServiceYaml: haLines.join('\n'),
    generatedTelegrams,
  };
}

/**
 * Resets all parameters of a device back to matching catalog defaults (by orderNumber),
 * or sensible type defaults (first select option / min number / false).
 */
export function resetDeviceParametersToDefaults(
  device: KnxDevice,
  catalog: CatalogItem[]
): KnxDevice {
  const catalogMatch = catalog.find(
    (item) => item.orderNumber === device.orderNumber
  );

  const resetParams = device.parameters.map((param) => {
    if (param.defaultValue !== undefined) {
      return { ...param, value: param.defaultValue };
    }
    const fromCatalog = catalogMatch?.defaultParameters.find(
      (dp) => dp.name === param.name || dp.label === param.label
    );
    if (fromCatalog) {
      return { ...param, value: fromCatalog.value };
    }
    if (param.type === 'select' && param.options && param.options.length > 0) {
      return { ...param, value: param.options[0].value };
    }
    if (param.type === 'number') {
      return { ...param, value: param.min ?? 0 };
    }
    if (param.type === 'boolean') {
      return { ...param, value: false };
    }
    return { ...param, value: '' };
  });

  return {
    ...device,
    parameters: resetParams,
    programming: { ...device.programming, Par: false },
  };
}

/**
 * Copies compatible parameter values (matched by name or label and type) from source to target device.
 */
export function copyCompatibleParameters(
  source: KnxDevice,
  target: KnxDevice
): { updated: KnxDevice; copiedCount: number } {
  let copiedCount = 0;

  const nextParams = target.parameters.map((targetParam) => {
    const match = source.parameters.find(
      (sp) =>
        sp.type === targetParam.type &&
        (sp.name === targetParam.name || sp.label === targetParam.label)
    );
    if (!match) return targetParam;

    if (targetParam.type === 'select' && targetParam.options) {
      const valid = targetParam.options.some((o) => o.value === String(match.value));
      if (!valid) return targetParam;
    }

    copiedCount += 1;
    return { ...targetParam, value: match.value };
  });

  return {
    copiedCount,
    updated: {
      ...target,
      parameters: nextParams,
      programming:
        copiedCount > 0 ? { ...target.programming, Par: false } : target.programming,
    },
  };
}
