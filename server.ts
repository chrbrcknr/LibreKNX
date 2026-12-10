import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import type { Request, Response } from 'express';
import type { CatalogItem, DptCode, KnxDevice, KnxProject, KnxTelegram } from './src/types/knx.ts';
import { parseGroupAddress, parsePhysicalAddress } from './src/utils/knxDpt.ts';
import { normalizeIpInterfaceConfig, validateIpInterfaceConfig } from './src/utils/ipInterfaceConfig.ts';
import { ServerJsonStorage } from './src/server/storage.ts';
import { KnxGatewayService } from './src/server/knxGateway.ts';
import { KnxDeviceProgrammer } from './src/server/knxDeviceProgrammer.ts';
import {
  downloadGithubKnxAsset,
  fetchGithubRepoReleases,
  listOpenKnxRepositories,
} from './src/server/openknxGithub.ts';

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const IS_PROD = process.env.NODE_ENV === 'production' || process.argv.includes('--prod');

const storage = new ServerJsonStorage();
const gateway = new KnxGatewayService();
const programmer = new KnxDeviceProgrammer(gateway);

function syncDirectoryFromProjects(projects: KnxProject[]): void {
  const entries: Array<{ address: string; name: string; dpt: DptCode }> = [];
  for (const proj of projects) {
    for (const ga of proj.groupAddresses ?? []) {
      entries.push({ address: ga.address, name: ga.name, dpt: ga.dpt });
    }
  }
  gateway.updateGroupAddressDirectory(entries);
}

syncDirectoryFromProjects(storage.getProjects());

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '50mb' }));

// Health & runtime identification
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    runtime: 'standalone-server',
    name: 'LibreKNX Standalone Server',
    version: '0.2.3',
    gateway: gateway.getStatus(),
  });
});

// Server-side project persistence
app.get('/api/projects', (_req: Request, res: Response) => {
  try {
    const projects = storage.getProjects();
    syncDirectoryFromProjects(projects);
    res.json({ projects });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Fehler beim Laden der Projekte.' });
  }
});

app.put('/api/projects', (req: Request, res: Response) => {
  try {
    const body = req.body as { projects?: unknown };
    if (!body || !Array.isArray(body.projects) || body.projects.length === 0) {
      res.status(400).json({ error: 'Feld "projects" (nicht-leeres Array) erforderlich.' });
      return;
    }
    const saved = storage.saveProjects(body.projects as KnxProject[]);
    syncDirectoryFromProjects(saved);
    res.json({ ok: true, count: saved.length });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Fehler beim Speichern der Projekte.' });
  }
});

// Server-side custom catalog persistence
app.get('/api/catalog', (_req: Request, res: Response) => {
  try {
    res.json({ items: storage.getCustomCatalog() });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Fehler beim Laden des Katalogs.' });
  }
});

app.put('/api/catalog', (req: Request, res: Response) => {
  try {
    const body = req.body as { items?: unknown };
    if (!body || !Array.isArray(body.items)) {
      res.status(400).json({ error: 'Feld "items" (Array) erforderlich.' });
      return;
    }
    const saved = storage.saveCustomCatalog(body.items as CatalogItem[]);
    res.json({ ok: true, count: saved.length });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Fehler beim Speichern des Katalogs.' });
  }
});

// Server-side IP interface config
app.get('/api/ip-interface', (_req: Request, res: Response) => {
  res.json({ config: storage.getIpInterface() });
});

app.put('/api/ip-interface', (req: Request, res: Response) => {
  const body = req.body as { config?: unknown };
  const normalized = normalizeIpInterfaceConfig(body?.config ?? body);
  const errors = validateIpInterfaceConfig(normalized, 'de');
  if (Object.keys(errors).length > 0) {
    res.status(400).json({ error: 'Ungültige IP-Interface-Konfiguration.', fields: errors });
    return;
  }
  const saved = storage.saveIpInterface(normalized);
  res.json({ ok: true, config: saved });
});

// KNX Gateway API
app.get('/api/knx/status', (_req: Request, res: Response) => {
  res.json({ status: gateway.getStatus() });
});

app.post('/api/knx/discover', async (_req: Request, res: Response) => {
  try {
    const gateways = await gateway.discover(1500);
    res.json({ gateways });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gateway-Suche fehlgeschlagen.' });
  }
});

app.post('/api/knx/connect', async (req: Request, res: Response) => {
  try {
    const body = req.body as Record<string, unknown> | undefined;
    const rawConfig =
      body && 'config' in body && body.config
        ? body.config
        : body && ('mode' in body || 'host' in body)
        ? body
        : storage.getIpInterface();
    const normalized = normalizeIpInterfaceConfig(rawConfig);
    const errors = validateIpInterfaceConfig(normalized, 'de');
    if (Object.keys(errors).length > 0) {
      res.status(400).json({ error: 'Ungültige Interface-Konfiguration.', fields: errors });
      return;
    }
    const status = await gateway.connect(normalized);
    storage.saveIpInterface(normalized);
    res.json({ ok: true, status });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Verbindung zum KNX-Gateway fehlgeschlagen.',
      status: gateway.getStatus(),
    });
  }
});

app.post('/api/knx/disconnect', async (_req: Request, res: Response) => {
  const status = await gateway.disconnect();
  res.json({ ok: true, status });
});

app.post('/api/knx/send', async (req: Request, res: Response) => {
  try {
    const body = req.body as {
      sourceAddress?: string;
      sourceName?: string;
      destinationAddress?: string;
      destinationName?: string;
      apci?: KnxTelegram['apci'];
      dpt?: DptCode;
      value?: string;
      rawHex?: string;
    };
    if (!body?.destinationAddress || !parseGroupAddress(body.destinationAddress)) {
      res.status(400).json({ error: 'Gültige Ziel-Gruppenadresse (z. B. 1/0/1) erforderlich.' });
      return;
    }
    const apci: KnxTelegram['apci'] =
      body.apci === 'GroupValueRead' || body.apci === 'GroupValueResponse'
        ? body.apci
        : 'GroupValueWrite';

    const result = await gateway.sendTelegram({
      sourceAddress: body.sourceAddress,
      sourceName: body.sourceName,
      destinationAddress: body.destinationAddress,
      destinationName: body.destinationName,
      apci,
      dpt: body.dpt,
      value: body.value,
      rawHex: body.rawHex,
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Fehler beim Senden des Telegramms.' });
  }
});

// KNX Device Programming & Diagnostics API
app.post('/api/knx/device/scan-prog-mode', async (req: Request, res: Response) => {
  try {
    const body = req.body as { timeoutMs?: number } | undefined;
    const timeout = Math.min(5000, Math.max(500, Number(body?.timeoutMs) || 1800));
    const physicalAddresses = await programmer.scanProgrammingMode(timeout);
    res.json({ ok: true, physicalAddresses });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Programmiermodus-Scan fehlgeschlagen.' });
  }
});

app.post('/api/knx/device/read-info', async (req: Request, res: Response) => {
  try {
    const body = req.body as { physicalAddress?: string } | undefined;
    if (!body?.physicalAddress || !parsePhysicalAddress(body.physicalAddress)) {
      res.status(400).json({ error: 'Gültige physikalische Adresse (z. B. 1.1.4) erforderlich.' });
      return;
    }
    const info = await programmer.readDeviceInfo(body.physicalAddress);
    res.json({ ok: info.reachable, info });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Geräteabfrage fehlgeschlagen.' });
  }
});

app.post('/api/knx/device/write-pa', async (req: Request, res: Response) => {
  try {
    const body = req.body as { physicalAddress?: string } | undefined;
    if (!body?.physicalAddress || !parsePhysicalAddress(body.physicalAddress)) {
      res.status(400).json({ error: 'Gültige Ziel-PA (z. B. 1.1.4) erforderlich.' });
      return;
    }
    const result = await programmer.writeIndividualAddress(body.physicalAddress);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'PA-Zuweisung fehlgeschlagen.' });
  }
});

app.post('/api/knx/device/program', async (req: Request, res: Response) => {
  try {
    const body = req.body as {
      projectId?: string;
      deviceId?: string;
      device?: KnxDevice;
      project?: KnxProject;
      mode?: 'full' | 'partial' | 'pa-only' | 'verify';
    } | undefined;

    const projects = storage.getProjects();
    const project = body?.project ?? projects.find((p) => p.id === body?.projectId) ?? projects[0];
    const device = body?.device ?? project?.devices.find((d) => d.id === body?.deviceId);
    if (!project || !device) {
      res.status(400).json({ error: 'Projekt oder Zielgerät nicht gefunden.' });
      return;
    }
    const mode =
      body?.mode === 'partial' || body?.mode === 'pa-only' || body?.mode === 'verify'
        ? body.mode
        : 'full';
    const result = await programmer.programDevice(device, project, mode);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Geräteprogrammierung fehlgeschlagen.' });
  }
});

app.post('/api/knx/device/scan-line', async (req: Request, res: Response) => {
  try {
    const body = req.body as {
      area?: number;
      line?: number;
      startDevice?: number;
      endDevice?: number;
    } | undefined;
    const area = Math.max(0, Math.min(15, Number(body?.area ?? 1) || 0));
    const line = Math.max(0, Math.min(15, Number(body?.line ?? 1) || 0));
    const startDevice = Math.max(0, Math.min(255, Number(body?.startDevice ?? 0) || 0));
    const endDevice = Math.max(0, Math.min(255, Number(body?.endDevice ?? 31) || 0));
    if (endDevice < startDevice) {
      res.status(400).json({ error: 'Endadresse darf nicht kleiner als die Startadresse sein.' });
      return;
    }
    if (endDevice - startDevice + 1 > 64) {
      res.status(400).json({ error: 'Maximal 64 Geräteadressen pro Bus-Scan erlaubt.' });
      return;
    }
    const devices = await programmer.scanLineDevices({ area, line, startDevice, endDevice });
    res.json({ ok: true, devices });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Linien-Bus-Scan fehlgeschlagen.' });
  }
});

app.post('/api/knx/device/read-memory', async (req: Request, res: Response) => {
  try {
    const body = req.body as {
      physicalAddress?: string;
      address?: number;
      length?: number;
    } | undefined;
    if (!body?.physicalAddress || !parsePhysicalAddress(body.physicalAddress)) {
      res.status(400).json({ error: 'Gültige physikalische Adresse (z. B. 1.1.4) erforderlich.' });
      return;
    }
    const address = Number(body.address);
    const length = Number(body.length);
    if (!Number.isFinite(address) || address < 0 || address > 0xffff) {
      res.status(400).json({ error: 'Gültige Speicheradresse (0x0000..0xFFFF) erforderlich.' });
      return;
    }
    if (!Number.isFinite(length) || length < 1 || length > 256) {
      res.status(400).json({ error: 'Gültige Leselänge (1..256 Bytes) erforderlich.' });
      return;
    }
    const result = await programmer.readMemoryRange(body.physicalAddress, address, length);
    res.json({ ok: !result.error, result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Speicherabfrage fehlgeschlagen.' });
  }
});

app.post('/api/knx/device/openknx-ft-info', async (req: Request, res: Response) => {
  try {
    const body = req.body as { physicalAddress?: string } | undefined;
    if (!body?.physicalAddress || !parsePhysicalAddress(body.physicalAddress)) {
      res.status(400).json({ error: 'Gültige physikalische Adresse (z. B. 1.1.4) erforderlich.' });
      return;
    }
    const info = await programmer.queryOpenKnxFileTransfer(body.physicalAddress);
    res.json({ ok: info.supported, info });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'OpenKNX OFM-Abfrage fehlgeschlagen.' });
  }
});

// Bus-Recovery endpoint (scan line + read AddressTables, AssociationTables & OFM capabilities)
app.post('/api/knx/device/recover-line', async (req: Request, res: Response) => {
  try {
    const body = req.body as {
      area?: number;
      line?: number;
      startDevice?: number;
      endDevice?: number;
    } | undefined;
    const area = Math.max(0, Math.min(15, Number(body?.area ?? 1) || 0));
    const line = Math.max(0, Math.min(15, Number(body?.line ?? 1) || 0));
    const startDevice = Math.max(0, Math.min(255, Number(body?.startDevice ?? 0) || 0));
    const endDevice = Math.max(0, Math.min(255, Number(body?.endDevice ?? 31) || 0));
    if (endDevice < startDevice) {
      res.status(400).json({ error: 'Endadresse darf nicht kleiner als die Startadresse sein.' });
      return;
    }
    if (endDevice - startDevice + 1 > 64) {
      res.status(400).json({ error: 'Maximal 64 Geräteadressen pro Bus-Recovery-Scan erlaubt.' });
      return;
    }
    const devices = await programmer.recoverLineDevices({ area, line, startDevice, endDevice });
    res.json({ ok: true, devices });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Bus-Recovery fehlgeschlagen.' });
  }
});

// Virtual KNX Bus (Rest-Bus Simulator) endpoints
app.get('/api/knx/virtual-bus', (_req: Request, res: Response) => {
  res.json({ devices: gateway.virtualBus.listDevices() });
});

app.post('/api/knx/virtual-bus/toggle-prog', (req: Request, res: Response) => {
  try {
    const body = req.body as { physicalAddress?: string; state?: boolean } | undefined;
    if (!body?.physicalAddress || !parsePhysicalAddress(body.physicalAddress)) {
      res.status(400).json({ error: 'Gültige physikalische Adresse erforderlich.' });
      return;
    }
    const programmingMode = gateway.virtualBus.toggleProgrammingMode(
      body.physicalAddress,
      typeof body.state === 'boolean' ? body.state : undefined
    );
    res.json({ ok: true, programmingMode, devices: gateway.virtualBus.listDevices() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Umschalten fehlgeschlagen.' });
  }
});

app.post('/api/knx/virtual-bus/seed-from-project', (req: Request, res: Response) => {
  try {
    const body = req.body as { project?: KnxProject; projectId?: string } | undefined;
    const projects = storage.getProjects();
    const project = body?.project ?? projects.find((p) => p.id === body?.projectId) ?? projects[0];
    if (!project) {
      res.status(400).json({ error: 'Kein Projekt zum Synchronisieren gefunden.' });
      return;
    }
    const devices = gateway.virtualBus.seedFromProject(project);
    res.json({ ok: true, devices });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Projekt-Sync fehlgeschlagen.' });
  }
});

app.post('/api/knx/virtual-bus/reset', (_req: Request, res: Response) => {
  gateway.virtualBus.resetDefaults();
  res.json({ ok: true, devices: gateway.virtualBus.listDevices() });
});

// OpenKNX GitHub Direct Catalog Import API
app.get('/api/catalog/openknx/repos', async (_req: Request, res: Response) => {
  try {
    const result = await listOpenKnxRepositories();
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'OpenKNX-Repositories nicht abrufbar.' });
  }
});

app.get('/api/catalog/openknx/releases', async (req: Request, res: Response) => {
  try {
    const owner = String(req.query.owner || 'OpenKNX');
    const repo = String(req.query.repo || '');
    if (!repo) {
      res.status(400).json({ error: 'Parameter "repo" erforderlich.' });
      return;
    }
    const releases = await fetchGithubRepoReleases(owner, repo);
    res.json({ ok: true, releases });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'GitHub-Releases nicht abrufbar.' });
  }
});

app.post('/api/catalog/openknx/fetch-asset', async (req: Request, res: Response) => {
  try {
    const body = req.body as { downloadUrl?: string; fileName?: string } | undefined;
    if (!body?.downloadUrl) {
      res.status(400).json({ error: 'Feld "downloadUrl" erforderlich.' });
      return;
    }
    const downloaded = await downloadGithubKnxAsset(body.downloadUrl, body.fileName);
    res.json({ ok: true, ...downloaded });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Asset-Download fehlgeschlagen.' });
  }
});

// Live Bus Monitor SSE stream
app.get('/api/knx/stream', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (eventName: string, data: unknown) => {
    res.write(`event: ${eventName}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  sendEvent('status', gateway.getStatus());

  const onStatus = (st: unknown) => sendEvent('status', st);
  const onTelegram = (tel: unknown) => sendEvent('telegram', tel);

  gateway.on('status', onStatus);
  gateway.on('telegram', onTelegram);

  const keepAlive = setInterval(() => {
    res.write(': keepalive\n\n');
  }, 25000);

  req.on('close', () => {
    clearInterval(keepAlive);
    gateway.off('status', onStatus);
    gateway.off('telegram', onTelegram);
  });
});

async function startServer() {
  const server = http.createServer(app);
  let viteClose: (() => Promise<void>) | null = null;

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: { server },
        watch: null,
      },
      appType: 'spa',
    });
    viteClose = () => vite.close();
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      const indexFile = path.resolve(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build-Verzeichnis dist/ nicht gefunden. Bitte zuerst "npm run build" ausführen.');
      }
    });
  }

  server.listen(PORT, HOST, () => {
    console.log(`LibreKNX Server aktiv auf http://${HOST}:${PORT} (${IS_PROD ? 'Produktion' : 'Entwicklung'})`);
  });

  const shutdown = async () => {
    await gateway.disconnect();
    if (viteClose) {
      await viteClose();
    }
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

void startServer();
