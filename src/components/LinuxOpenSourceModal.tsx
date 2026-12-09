import React, { useMemo, useState } from 'react';
import { Check, Container, Copy, Download, Network, Package, Scale, Terminal, X } from 'lucide-react';
import { KnxIpInterfaceConfig, KnxProject } from '../types/knx';
import { generateHacsIntegrationZip, generateHomeAssistantKnxYaml } from '../utils/haExport';
import { buildKnxdDaemonCommand, deriveKnxdUrl } from '../utils/ipInterfaceConfig';

interface LinuxOpenSourceModalProps {
  isOpen: boolean;
  project: KnxProject;
  ipInterface: KnxIpInterfaceConfig;
  onOpenIpInterface: () => void;
  onClose: () => void;
}

export const LinuxOpenSourceModal: React.FC<LinuxOpenSourceModalProps> = ({
  isOpen,
  project,
  ipInterface,
  onOpenIpInterface,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<'hacs' | 'docker' | 'licenses' | 'linux'>('hacs');
  const [copiedYaml, setCopiedYaml] = useState(false);

  const knxYaml = useMemo(() => generateHomeAssistantKnxYaml(project), [project]);

  if (!isOpen) return null;

  const handleCopyYaml = async () => {
    try {
      await navigator.clipboard.writeText(knxYaml);
      setCopiedYaml(true);
      window.setTimeout(() => setCopiedYaml(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleDownloadYaml = () => {
    const blob = new Blob([knxYaml], { type: 'text/yaml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `knx_${project.projectNumber || 'ha'}.yaml`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadHacsZip = async () => {
    const bytes = await generateHacsIntegrationZip(project);
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `libreknx_hacs.zip`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="linux-oss-title"
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
            <h2 id="linux-oss-title" className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Home Assistant (HACS), Lizenzen & Linux-Betrieb
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Dialog schließen"
            className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Sub-Tabs */}
        <div
          role="tablist"
          aria-label="Open-Source- & HACS-Bereiche"
          className="flex border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 px-4"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'hacs'}
            onClick={() => setActiveTab('hacs')}
            className={`inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'hacs'
                ? 'border-sky-600 text-sky-700 dark:text-sky-300'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Package className="w-3.5 h-3.5" aria-hidden="true" />
            Home Assistant & HACS
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'docker'}
            onClick={() => setActiveTab('docker')}
            className={`inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'docker'
                ? 'border-sky-600 text-sky-700 dark:text-sky-300'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Container className="w-3.5 h-3.5" aria-hidden="true" />
            Docker-Server
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'licenses'}
            onClick={() => setActiveTab('licenses')}
            className={`inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'licenses'
                ? 'border-sky-600 text-sky-700 dark:text-sky-300'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Scale className="w-3.5 h-3.5" aria-hidden="true" />
            Lizenzen & Markenrecht
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'linux'}
            onClick={() => setActiveTab('linux')}
            className={`inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'linux'
                ? 'border-sky-600 text-sky-700 dark:text-sky-300'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
            Linux & knxd
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
          {activeTab === 'hacs' && (
            <>
              <section className="space-y-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Home Assistant (HACS) &amp; direkte Nutzung der HA-KNX-Schnittstelle
                </h3>
                <p>
                  Über HACS (<code className="font-mono">custom_components/libreknx_ha</code>)
                  registriert LibreKNX über <code className="font-mono">panel_custom</code> ein
                  eigenes Seitenleisten-Panel und bindet per WebSocket-Bridge direkt deine bereits
                  konfigurierte Home-Assistant-KNX-Integration (<code className="font-mono">xknx</code>{' '}
                  via <code className="font-mono">knx.send</code> / <code className="font-mono">knx.read</code>{' '}
                  &amp; Telegramm-Stream) ein — es wird kein zweiter KNXnet/IP-Tunnel benötigt.
                </p>
                <div className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 space-y-1">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Standalone-Server (Browser-App ohne Home Assistant)
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Startet mit <code className="font-mono">npm run build &amp;&amp; npm start</code> einen
                    eigenen Node/Express-Server auf Port 3000 inkl. serverseitiger Projektspeicherung,
                    LAN-Gateway-Suche und nativer KNXnet/IP-Tunneling-/Routing- sowie{' '}
                    <code className="font-mono">knxd</code>-Bridge (<code className="font-mono">npm run build:ha</code>{' '}
                    baut zusätzlich das Frontend direkt ins HACS-Verzeichnis).
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleDownloadHacsZip}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded-md transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    HACS-Paket (.zip) generieren
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadYaml}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-md"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    knx.yaml herunterladen
                  </button>
                </div>
              </section>

              <section className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Automatisch erzeugte Home Assistant <code className="font-mono">knx.yaml</code> ({project.name})
                  </h3>
                  <button
                    type="button"
                    onClick={handleCopyYaml}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded text-slate-700 dark:text-slate-200"
                  >
                    {copiedYaml ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                        Kopiert
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" aria-hidden="true" />
                        YAML kopieren
                      </>
                    )}
                  </button>
                </div>
                <pre className="p-3.5 bg-slate-950 text-slate-100 rounded-md font-mono text-[11px] overflow-x-auto max-h-64">
                  {knxYaml}
                </pre>
              </section>
            </>
          )}

          {activeTab === 'docker' && (
            <div className="space-y-4">
              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  LibreKNX als Docker-Server betreiben (Self-Hosted)
                </h3>
                <p>
                  Mit dem mitgelieferten Multi-Stage-<code className="font-mono">Dockerfile</code> und{' '}
                  <code className="font-mono">docker-compose.yml</code> läuft LibreKNX als leichter
                  Node-22-Container (MIT-kompatibel) inklusive persistenter Projekt-/Katalog-Ablage unter{' '}
                  <code className="font-mono">/app/data</code>, Virtuellem Test-Bus, OpenKNX-GitHub-Proxy und KNXnet/IP-Gateway.
                </p>
                <pre className="p-3 bg-slate-950 text-slate-100 rounded-md font-mono text-[11px] overflow-x-auto">
{`# Container bauen und im Hintergrund starten
docker compose up -d --build

# Oder direkt mit Docker ohne Compose
docker build -t libreknx:latest .
docker run -d --name libreknx \\
  -p 3000:3000 \\
  -v libreknx_data:/app/data \\
  -e LIBREKNX_DATA_DIR=/app/data \\
  libreknx:latest`}
                </pre>
              </section>
              <section className="p-3 rounded-md border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 space-y-1">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Hinweis zu KNXnet/IP Multicast &amp; LAN-Suche unter Linux
                </div>
                <p className="text-[11px] text-slate-700 dark:text-slate-300">
                  Für automatisches UDP-Multicast-Discovery (<code className="font-mono">224.0.23.12:3671</code>)
                  oder KNXnet/IP-Routing im lokalen LAN empfiehlt sich unter Linux{' '}
                  <code className="font-mono">network_mode: host</code> in der{' '}
                  <code className="font-mono">docker-compose.yml</code>. Bei reinem Tunneling (Unicast-UDP) oder Nutzung des Virtuellen Test-Busses reicht das Standard-Bridge-Netzwerk mit Port{' '}
                  <code className="font-mono">3000:3000</code>.
                </p>
              </section>
            </div>
          )}

          {activeTab === 'licenses' && (
            <div className="space-y-4">
              <section className="space-y-1">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  1. Quellcode & HACS-Kompatibilität (MIT-Lizenz)
                </h3>
                <p>
                  Der komplette Code dieser Workbench steht unter der <strong>MIT-Lizenz</strong>{' '}
                  (siehe <code className="font-mono">LICENSE</code>). MIT ist zu 100 % kompatibel mit
                  Home Assistant (Apache-2.0) und den offiziellen HACS-Richtlinien — du darfst das
                  Projekt frei auf GitHub veröffentlichen und über HACS verteilen.
                </p>
              </section>

              <section className="space-y-1">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  2. Markenrecht: „ETS6“ und „KNX“
                </h3>
                <p>
                  <strong>ETS</strong> und das offizielle KNX-Logo sind eingetragene Marken der KNX
                  Association. Für ein öffentliches Open-Source-Repo oder HACS-Listing darf die App
                  nicht als offizielles „ETS6“ oder mit dem geschützten KNX-Logo vermarktet werden.
                  Ein neutraler Name wie <strong>LibreKNX</strong> mit dem Hinweis{' '}
                  <em>„kompatibel mit .knxproj-Dateien“</em> ist rechtlich sauber.
                </p>
              </section>

              <section className="space-y-1">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  3. `.knxproj` vs. Hersteller-Kataloge (`.knxprod`) &amp; § 95a UrhG
                </h3>
                <p>
                  Das Parsen unverschlüsselter <code className="font-mono">.knxproj</code>-Projektdateien
                  (ZIP + XML) und die Nutzung von KNXnet/IP / <code className="font-mono">xknx</code>{' '}
                  sind im Open-Source-Bereich etabliert. Proprietäre Hersteller-Applikationen (
                  <code className="font-mono">.knxprod</code>) werden <strong>nicht</strong> im Repo
                  mitgeliefert; verschlüsselte ETS-Container werden bewusst nicht entschlüsselt. Endnutzer
                  importieren eigene <code className="font-mono">.knxprod</code>-Dateien rein lokal im Browser.
                </p>
              </section>

              <section className="space-y-1">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  4. Datenschutz (DSGVO) &amp; Haftungsausschluss (230 V / DIN VDE)
                </h3>
                <p>
                  Die Anwendung läuft 100 % lokal ohne Cloud-Telemetrie oder Tracking (Details in{' '}
                  <code className="font-mono">LEGAL_AND_LICENSING.md</code>). Änderungen an realen
                  230 V / 400 V Elektroinstallationen dürfen ausschließlich durch qualifizierte
                  Elektrofachkräfte geprüft und in Betrieb genommen werden.
                </p>
              </section>
            </div>
          )}

          {activeTab === 'linux' && (
            <div className="space-y-4">
              <section className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Echte Bus-Anbindung unter Linux mit knxd
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenIpInterface();
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 whitespace-nowrap"
                  >
                    <Network className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                    IP-Interface anpassen ({ipInterface.host}:{ipInterface.port})
                  </button>
                </div>
                <p>
                  Unter Ubuntu, Debian oder Arch Linux verbindet sich der Open-Source-Daemon{' '}
                  <code className="font-mono">knxd</code> mit USB-, RS232- oder KNXnet/IP-Schnittstellen:
                </p>
                <pre className="p-3 bg-slate-950 text-slate-100 rounded-md font-mono text-[11px] overflow-x-auto">
{`# Ubuntu / Debian Installation
sudo apt install knxd knxd-tools

# knxd mit konfiguriertem KNXnet/IP-Interface starten (${ipInterface.label})
${buildKnxdDaemonCommand(ipInterface)}

# Telegramm direkt auf den KNX-Bus senden
knxtool groupswrite ${deriveKnxdUrl(ipInterface)} 1/0/1 1`}
                </pre>
              </section>
              <section className="space-y-1">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Linux-Desktop-Paketierung
                </h3>
                <p>
                  Die Web-App lässt sich über Tauri oder Electron direkt als{' '}
                  <code className="font-mono">.AppImage</code>, <code className="font-mono">.deb</code>{' '}
                  oder Flatpak für Linux Desktops paketieren.
                </p>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
