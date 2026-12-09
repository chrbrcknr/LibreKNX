export interface OpenKnxPresetRepo {
  owner: string;
  repo: string;
  title: string;
  description: string;
}

export interface OpenKnxReleaseAsset {
  name: string;
  size: number;
  downloadUrl: string;
  contentType: string;
}

export interface OpenKnxReleaseInfo {
  tagName: string;
  name: string;
  publishedAt: string;
  htmlUrl: string;
  assets: OpenKnxReleaseAsset[];
}

export const OPENKNX_PRESET_REPOS: OpenKnxPresetRepo[] = [
  {
    owner: 'OpenKNX',
    repo: 'OAM-LogicModule',
    title: 'OAM-LogicModule (Logikmodul)',
    description: 'Zeitschaltuhren, Gatter, Schwellwerte, Zähler & Szenen',
  },
  {
    owner: 'OpenKNX',
    repo: 'OAM-SensorModule',
    title: 'OAM-SensorModule (Klima / CO2 / VOC)',
    description: 'Temperatur-, Feuchte-, Luftdruck- & Luftqualitätssensoren',
  },
  {
    owner: 'OpenKNX',
    repo: 'OAM-RaumController',
    title: 'OAM-RaumController (Raumregler & Szenen)',
    description: 'Raumtemperaturregler, Lüftung, Bedienfunktionen & Präsenz-Logik',
  },
  {
    owner: 'OpenKNX',
    repo: 'OAM-TouchRound',
    title: 'OAM-TouchRound (Rundes Touch-Display)',
    description: 'Touch-Raumcontroller auf RP2040/ESP32-Basis',
  },
  {
    owner: 'OpenKNX',
    repo: 'OAM-SwitchActuator',
    title: 'OAM-SwitchActuator (Schaltaktor)',
    description: 'Mehrkanal-Schaltaktor-Applikation mit Logik- & Treppenlichtfunktionen',
  },
  {
    owner: 'OpenKNX',
    repo: 'OAM-ShutterController',
    title: 'OAM-ShutterController (Jalousieaktor)',
    description: 'Rollladen-, Jalousie- & Beschattungssteuerung mit Sonnenstands-Nachführung',
  },
  {
    owner: 'OpenKNX',
    repo: 'OAM-WeatherWN90LP',
    title: 'OAM-WeatherWN90LP (Wetterstation)',
    description: 'Wind, Regen, Helligkeit, Sonnenstand & Beschattungsgrenzwerte',
  },
  {
    owner: 'OpenKNX',
    repo: 'OAM-Meter',
    title: 'OAM-Meter (Smart-Meter & S0/Modbus)',
    description: 'Energiezähler-Auslesung für Strom, Wasser und Gas',
  },
  {
    owner: 'OpenKNX',
    repo: 'OAM-BinaryInput',
    title: 'OAM-BinaryInput (Binäreingang)',
    description: 'Mehrkanaliger Taster-/Kontakt-Eingang mit Lang/Kurz-Auswertung',
  },
];

const REPO_SEGMENT_RE = /^[a-zA-Z0-9_.-]{1,100}$/;
const ALLOWED_GITHUB_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'api.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'raw.githubusercontent.com',
]);

export function validateGithubRepoSlug(owner: string, repo: string): { owner: string; repo: string } {
  const cleanOwner = owner.trim();
  const cleanRepo = repo.trim();
  if (!REPO_SEGMENT_RE.test(cleanOwner) || !REPO_SEGMENT_RE.test(cleanRepo)) {
    throw new Error('Ungültiger GitHub-Repository-Name (erwartet: Owner/Repository).');
  }
  return { owner: cleanOwner, repo: cleanRepo };
}

export function isAllowedGithubAssetUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_GITHUB_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function isSupportedKnxAssetName(name: string): boolean {
  return /\.(knxprod|xml|zip)$/i.test(name.trim());
}

export async function listOpenKnxRepositories(): Promise<{
  repos: OpenKnxPresetRepo[];
  source: 'github-live' | 'preset-fallback';
  warning?: string;
}> {
  try {
    const resp = await fetch('https://api.github.com/orgs/OpenKNX/repos?per_page=50&sort=updated', {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'LibreKNX-Server/0.2',
      },
      signal: AbortSignal.timeout(4500),
    });
    if (!resp.ok) {
      throw new Error(`GitHub API HTTP ${resp.status}`);
    }
    const json = (await resp.json()) as Array<{
      name?: string;
      owner?: { login?: string };
      description?: string | null;
      archived?: boolean;
    }>;

    const oamRepos = json
      .filter((r) => !r.archived && r.name && /^(OAM-|OFM-)/i.test(r.name))
      .map((r) => ({
        owner: r.owner?.login || 'OpenKNX',
        repo: r.name!,
        title: r.name!,
        description: r.description || 'OpenKNX Applikationsmodul',
      }));

    if (oamRepos.length === 0) {
      return { repos: OPENKNX_PRESET_REPOS, source: 'preset-fallback' };
    }

    // Merge presets first (so curated German titles remain at top) then remaining live repos
    const seen = new Set(OPENKNX_PRESET_REPOS.map((p) => `${p.owner}/${p.repo}`.toLowerCase()));
    const combined = [...OPENKNX_PRESET_REPOS];
    for (const r of oamRepos) {
      const key = `${r.owner}/${r.repo}`.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        combined.push(r);
      }
    }
    return { repos: combined, source: 'github-live' };
  } catch (err) {
    return {
      repos: OPENKNX_PRESET_REPOS,
      source: 'preset-fallback',
      warning:
        err instanceof Error
          ? `GitHub-Live-Liste nicht erreichbar (${err.message}) — zeige kuratierte OpenKNX-Auswahl.`
          : 'GitHub-Live-Liste nicht erreichbar — zeige kuratierte OpenKNX-Auswahl.',
    };
  }
}

export async function fetchGithubRepoReleases(
  owner: string,
  repo: string
): Promise<OpenKnxReleaseInfo[]> {
  const clean = validateGithubRepoSlug(owner, repo);
  const url = `https://api.github.com/repos/${encodeURIComponent(clean.owner)}/${encodeURIComponent(
    clean.repo
  )}/releases?per_page=8`;

  const resp = await fetch(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'LibreKNX-Server/0.2',
    },
    signal: AbortSignal.timeout(7000),
  });

  if (!resp.ok) {
    throw new Error(
      `GitHub-Releases für ${clean.owner}/${clean.repo} nicht abrufbar (HTTP ${resp.status}).`
    );
  }

  const raw = (await resp.json()) as Array<{
    tag_name?: string;
    name?: string;
    published_at?: string;
    html_url?: string;
    assets?: Array<{
      name?: string;
      size?: number;
      browser_download_url?: string;
      content_type?: string;
    }>;
  }>;

  return raw.map((rel) => ({
    tagName: rel.tag_name || 'release',
    name: rel.name || rel.tag_name || 'Release',
    publishedAt: rel.published_at || '',
    htmlUrl: rel.html_url || `https://github.com/${clean.owner}/${clean.repo}/releases`,
    assets: (rel.assets ?? [])
      .filter(
        (a): a is Required<Pick<typeof a, 'name' | 'browser_download_url'>> & typeof a =>
          Boolean(a.name && a.browser_download_url && isSupportedKnxAssetName(a.name))
      )
      .map((a) => ({
        name: a.name,
        size: Number(a.size || 0),
        downloadUrl: a.browser_download_url,
        contentType: a.content_type || 'application/octet-stream',
      })),
  }));
}

export async function downloadGithubKnxAsset(
  downloadUrl: string,
  expectedFileName?: string
): Promise<{ fileName: string; base64: string; byteLength: number }> {
  if (!isAllowedGithubAssetUrl(downloadUrl)) {
    throw new Error('Nur verifizierte HTTPS-GitHub-Download-URLs sind zulässig.');
  }

  const resp = await fetch(downloadUrl, {
    headers: {
      Accept: 'application/octet-stream',
      'User-Agent': 'LibreKNX-Server/0.2',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(15000),
  });

  if (!resp.ok) {
    throw new Error(`Download fehlgeschlagen (GitHub HTTP ${resp.status}).`);
  }

  const finalUrl = resp.url || downloadUrl;
  if (!isAllowedGithubAssetUrl(finalUrl)) {
    throw new Error('Weiterleitungsziel liegt außerhalb der zulässigen GitHub-Domains.');
  }

  const arr = await resp.arrayBuffer();
  if (arr.byteLength > 25 * 1024 * 1024) {
    throw new Error('Asset überschreitet das maximale Limit von 25 MB.');
  }

  const buf = Buffer.from(arr);
  const fileName =
    expectedFileName?.trim() ||
    decodeURIComponent(finalUrl.split('/').pop() || 'openknx_catalog.knxprod');

  return {
    fileName,
    base64: buf.toString('base64'),
    byteLength: buf.byteLength,
  };
}
