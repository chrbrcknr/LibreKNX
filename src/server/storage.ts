import fs from 'node:fs';
import path from 'node:path';
import type { CatalogItem, KnxIpInterfaceConfig, KnxProject } from '../types/knx.ts';
import { DEMO_PROJECTS } from '../utils/starterData.ts';
import {
  DEFAULT_IP_INTERFACE_CONFIG,
  normalizeIpInterfaceConfig,
} from '../utils/ipInterfaceConfig.ts';

const ALLOWED_FILES = new Set(['projects.json', 'catalog.json', 'ip-interface.json']);

export class ServerJsonStorage {
  private readonly baseDir: string;

  constructor(customBaseDir?: string) {
    this.baseDir = path.resolve(customBaseDir || process.env.LIBREKNX_DATA_DIR || path.join(process.cwd(), 'data'));
    fs.mkdirSync(this.baseDir, { recursive: true });
  }

  private resolveSafeFile(filename: string): string {
    if (!ALLOWED_FILES.has(filename)) {
      throw new Error(`Unzulässiger Speicher-Dateiname: ${filename}`);
    }
    const resolved = path.resolve(this.baseDir, filename);
    if (!resolved.startsWith(this.baseDir + path.sep)) {
      throw new Error('Ungültiger Speicherpfad außerhalb des Datenverzeichnisses.');
    }
    return resolved;
  }

  private readJsonFile<T>(filename: string, fallback: T): T {
    const filePath = this.resolveSafeFile(filename);
    if (!fs.existsSync(filePath)) {
      return fallback;
    }
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  private writeJsonAtomic(filename: string, data: unknown): void {
    const filePath = this.resolveSafeFile(filename);
    const tmpPath = path.resolve(this.baseDir, `${filename}.${process.pid}.tmp`);
    if (!tmpPath.startsWith(this.baseDir + path.sep)) {
      throw new Error('Ungültiger temporärer Speicherpfad.');
    }
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
  }

  getProjects(): KnxProject[] {
    const filePath = this.resolveSafeFile('projects.json');
    if (!fs.existsSync(filePath)) {
      this.writeJsonAtomic('projects.json', DEMO_PROJECTS);
      return structuredClone(DEMO_PROJECTS);
    }
    const parsed = this.readJsonFile<unknown>('projects.json', DEMO_PROJECTS);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed as KnxProject[];
    }
    return structuredClone(DEMO_PROJECTS);
  }

  saveProjects(projects: KnxProject[]): KnxProject[] {
    if (!Array.isArray(projects) || projects.length === 0) {
      throw new Error('Projektliste darf nicht leer sein.');
    }
    this.writeJsonAtomic('projects.json', projects);
    return projects;
  }

  getCustomCatalog(): CatalogItem[] {
    const parsed = this.readJsonFile<unknown>('catalog.json', []);
    return Array.isArray(parsed) ? (parsed as CatalogItem[]) : [];
  }

  saveCustomCatalog(items: CatalogItem[]): CatalogItem[] {
    if (!Array.isArray(items)) {
      throw new Error('Katalog muss eine Liste sein.');
    }
    this.writeJsonAtomic('catalog.json', items);
    return items;
  }

  getIpInterface(): KnxIpInterfaceConfig {
    const parsed = this.readJsonFile<unknown>('ip-interface.json', DEFAULT_IP_INTERFACE_CONFIG);
    return normalizeIpInterfaceConfig(parsed);
  }

  saveIpInterface(config: unknown): KnxIpInterfaceConfig {
    const normalized = normalizeIpInterfaceConfig({
      ...(typeof config === 'object' && config ? config : {}),
      updatedAt: new Date().toISOString(),
    });
    this.writeJsonAtomic('ip-interface.json', normalized);
    return normalized;
  }
}
