import { DEFAULT_HOTKEYS, type HotkeyBindings, sanitizeHotkeys } from './hotkeys';
import { DEFAULT_HOVER_CONFIG, sanitizeHoverDelayMs } from './hover-intent';
import { type OverlayPosition, sanitizeOverlayPositions } from './overlay-position';
import { DEFAULT_EXTENSION_FOLDER } from './update';

export type GlossLanguage = 'eng' | 'ger';
export type TranslationDisplayMode = 'off' | 'en' | 'de';

export interface ExtensionSettings {
  serverUrl: string;
  apiToken: string;
  extensionFolder: string;
  glossLang: GlossLanguage;
  translationMode: TranslationDisplayMode;
  romaji: boolean;
  highlightLimit: number;
  hoverDelayMs: number;
  pauseOnHover: boolean;
  requireShiftForHover: boolean;
  autoPauseEachLine: boolean;
  backgroundAutoSync: boolean;
  ankiConnectEnabled: boolean;
  ankiConnectUrl: string;
  ankiDeckName: string;
  ankiModelName: string;
  urlMappings: Record<string, number>;
  animeMappings: Record<string, number>;
  overlayPositions: Record<string, OverlayPosition>;
  hotkeys: HotkeyBindings;
}

export type ExtensionPreferenceSettings = Omit<
  ExtensionSettings,
  'urlMappings' | 'animeMappings' | 'overlayPositions'
>;

export const DEFAULT_SERVER_URL = '';
export const DEFAULT_ANKI_CONNECT_URL = 'http://localhost:8765';
export const DEFAULT_ANKI_DECK_NAME = 'Sensei';
export const DEFAULT_ANKI_MODEL_NAME = 'Sensei Japanese';

export const DEFAULT_SETTINGS: ExtensionSettings = {
  serverUrl: DEFAULT_SERVER_URL,
  apiToken: '',
  extensionFolder: DEFAULT_EXTENSION_FOLDER,
  glossLang: 'eng',
  translationMode: 'off',
  romaji: false,
  highlightLimit: 3,
  hoverDelayMs: DEFAULT_HOVER_CONFIG.hoverDelayMs,
  pauseOnHover: DEFAULT_HOVER_CONFIG.pauseOnHover,
  requireShiftForHover: DEFAULT_HOVER_CONFIG.requireShiftForHover,
  autoPauseEachLine: false,
  backgroundAutoSync: true,
  ankiConnectEnabled: false,
  ankiConnectUrl: DEFAULT_ANKI_CONNECT_URL,
  ankiDeckName: DEFAULT_ANKI_DECK_NAME,
  ankiModelName: DEFAULT_ANKI_MODEL_NAME,
  urlMappings: {},
  animeMappings: {},
  overlayPositions: {},
  hotkeys: DEFAULT_HOTKEYS,
};

export const SETTINGS_STORAGE_KEY = 'sensei_settings';
export const URL_MAPPINGS_STORAGE_KEY = 'sensei_url_mappings';
export const ANIME_MAPPINGS_STORAGE_KEY = 'sensei_anime_mappings';
export const OVERLAY_POSITIONS_STORAGE_KEY = 'sensei_overlay_positions';

export const MAX_URL_MAPPINGS = 500;
export const MAX_ANIME_MAPPINGS = 200;
export const MAX_OVERLAY_POSITIONS = 200;

const MAP_SETTING_KEYS = new Set<keyof ExtensionSettings>([
  'urlMappings',
  'animeMappings',
  'overlayPositions',
]);

export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed.includes('<') || trimmed.includes('>')) {
    return '';
  }
  return trimmed;
}

export function isServerUrlConfigured(raw: string): boolean {
  const url = normalizeServerUrl(raw);
  return /^https?:\/\/.+/.test(url);
}

/**
 * Retains up to the newest `maxEntries` keys of a record (using insertion order, oldest first).
 */
export function capRecordEntries<T>(
  record: Record<string, T>,
  maxEntries: number,
): Record<string, T> {
  const cap = Math.max(0, Math.floor(maxEntries));
  const entries = Object.entries(record);
  if (entries.length <= cap) {
    return record;
  }
  const kept = cap === 0 ? [] : entries.slice(entries.length - cap);
  return Object.fromEntries(kept);
}

/**
 * Orders a newly patched map so added or modified entries move to the newest tail before capping.
 */
function promoteChangedEntries<T>(
  previous: Record<string, T>,
  next: Record<string, T>,
  equals: (a: T, b: T) => boolean,
): Record<string, T> {
  const unchanged: Array<[string, T]> = [];
  const updated: Array<[string, T]> = [];
  for (const [key, val] of Object.entries(next)) {
    const prevVal = previous[key];
    if (prevVal !== undefined && equals(prevVal, val)) {
      unchanged.push([key, val]);
    } else {
      updated.push([key, val]);
    }
  }
  return Object.fromEntries([...unchanged, ...updated]);
}

export function sanitizeUrlMappings(
  raw: unknown,
  maxEntries = MAX_URL_MAPPINGS,
): Record<string, number> {
  if (typeof raw !== 'object' || raw === null) {
    return {};
  }
  const clean: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof k === 'string' && k.trim() !== '' && typeof v === 'number' && Number.isFinite(v)) {
      clean[k] = v;
    }
  }
  return capRecordEntries(clean, maxEntries);
}

export function sanitizeSettings(partial?: Partial<ExtensionSettings> | null): ExtensionSettings {
  const merged = { ...DEFAULT_SETTINGS, ...(partial ?? {}) };
  const glossLang: GlossLanguage = merged.glossLang === 'ger' ? 'ger' : 'eng';
  const translationMode: TranslationDisplayMode =
    merged.translationMode === 'en' || merged.translationMode === 'de'
      ? merged.translationMode
      : 'off';
  const rawLimit = Number(merged.highlightLimit);
  const highlightLimit = Number.isFinite(rawLimit)
    ? Math.max(0, Math.min(20, Math.round(rawLimit)))
    : DEFAULT_SETTINGS.highlightLimit;

  const ankiUrl = normalizeServerUrl(String(merged.ankiConnectUrl ?? DEFAULT_ANKI_CONNECT_URL));
  const ankiDeck = String(merged.ankiDeckName ?? DEFAULT_ANKI_DECK_NAME).trim();
  const ankiModel = String(merged.ankiModelName ?? DEFAULT_ANKI_MODEL_NAME).trim();
  const extensionFolder = String(merged.extensionFolder ?? DEFAULT_EXTENSION_FOLDER).trim();

  return {
    serverUrl: normalizeServerUrl(String(merged.serverUrl ?? DEFAULT_SERVER_URL)),
    apiToken: String(merged.apiToken ?? '').trim(),
    extensionFolder: extensionFolder || DEFAULT_EXTENSION_FOLDER,
    glossLang,
    translationMode,
    romaji: Boolean(merged.romaji),
    highlightLimit,
    hoverDelayMs: sanitizeHoverDelayMs(merged.hoverDelayMs),
    pauseOnHover: Boolean(merged.pauseOnHover),
    requireShiftForHover: Boolean(merged.requireShiftForHover),
    autoPauseEachLine: Boolean(merged.autoPauseEachLine),
    backgroundAutoSync: Boolean(merged.backgroundAutoSync),
    ankiConnectEnabled: Boolean(merged.ankiConnectEnabled),
    ankiConnectUrl: isServerUrlConfigured(ankiUrl) ? ankiUrl : DEFAULT_ANKI_CONNECT_URL,
    ankiDeckName: ankiDeck || DEFAULT_ANKI_DECK_NAME,
    ankiModelName: ankiModel || DEFAULT_ANKI_MODEL_NAME,
    urlMappings: sanitizeUrlMappings(merged.urlMappings, MAX_URL_MAPPINGS),
    animeMappings: sanitizeUrlMappings(merged.animeMappings, MAX_ANIME_MAPPINGS),
    overlayPositions: capRecordEntries(
      sanitizeOverlayPositions(merged.overlayPositions),
      MAX_OVERLAY_POSITIONS,
    ),
    hotkeys: sanitizeHotkeys(merged.hotkeys),
  };
}

export function extractPreferenceSettings(
  settings: ExtensionSettings,
): ExtensionPreferenceSettings {
  const copy: Partial<ExtensionSettings> = { ...settings };
  delete copy.urlMappings;
  delete copy.animeMappings;
  delete copy.overlayPositions;
  return copy as ExtensionPreferenceSettings;
}

export function hasContentRelevantStorageChange(changes: Record<string, unknown>): {
  prefsChanged: boolean;
  positionsChanged: boolean;
} {
  return {
    prefsChanged: Object.prototype.hasOwnProperty.call(changes, SETTINGS_STORAGE_KEY),
    positionsChanged: Object.prototype.hasOwnProperty.call(changes, OVERLAY_POSITIONS_STORAGE_KEY),
  };
}

export interface SettingsStorageAreaLike {
  get(keys?: string | string[] | Record<string, unknown> | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

function getBrowserStorage(): SettingsStorageAreaLike | null {
  const g = globalThis as unknown as {
    browser?: { storage?: { local?: SettingsStorageAreaLike } };
    chrome?: { storage?: { local?: SettingsStorageAreaLike } };
  };
  return g.browser?.storage?.local ?? g.chrome?.storage?.local ?? null;
}

let memorySettings: ExtensionSettings = { ...DEFAULT_SETTINGS };
let writeQueue: Promise<unknown> = Promise.resolve();

// Serializes settings reads-modify-writes within the current extension JS context
// (background, popup, options, or content) to prevent lost concurrent bucket updates.
function enqueueSettingsOp<T>(op: () => Promise<T>): Promise<T> {
  const run = writeQueue.then(op, op);
  writeQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

const ALL_SPLIT_KEYS = [
  SETTINGS_STORAGE_KEY,
  URL_MAPPINGS_STORAGE_KEY,
  ANIME_MAPPINGS_STORAGE_KEY,
  OVERLAY_POSITIONS_STORAGE_KEY,
];

interface ReadStorageResult {
  settings: ExtensionSettings;
  needsMigration: boolean;
  migrationPayload: Record<string, unknown>;
}

async function readFromStorageArea(storage: SettingsStorageAreaLike): Promise<ReadStorageResult> {
  const result = await storage.get(ALL_SPLIT_KEYS);
  const rawPrefs = (result?.[SETTINGS_STORAGE_KEY] ?? undefined) as
    | (Partial<ExtensionSettings> & Record<string, unknown>)
    | undefined;

  const hasLegacyUrl = Boolean(rawPrefs && 'urlMappings' in rawPrefs);
  const hasLegacyAnime = Boolean(rawPrefs && 'animeMappings' in rawPrefs);
  const hasLegacyPositions = Boolean(rawPrefs && 'overlayPositions' in rawPrefs);

  const rawUrlMappings = result?.[URL_MAPPINGS_STORAGE_KEY] ?? rawPrefs?.urlMappings;
  const rawAnimeMappings = result?.[ANIME_MAPPINGS_STORAGE_KEY] ?? rawPrefs?.animeMappings;
  const rawOverlayPositions =
    result?.[OVERLAY_POSITIONS_STORAGE_KEY] ?? rawPrefs?.overlayPositions;

  const settings = sanitizeSettings({
    ...(rawPrefs ?? {}),
    urlMappings: rawUrlMappings as Record<string, number> | undefined,
    animeMappings: rawAnimeMappings as Record<string, number> | undefined,
    overlayPositions: rawOverlayPositions as Record<string, OverlayPosition> | undefined,
  });

  const migrationPayload: Record<string, unknown> = {};
  let needsMigration = false;

  if (hasLegacyUrl && result?.[URL_MAPPINGS_STORAGE_KEY] === undefined) {
    migrationPayload[URL_MAPPINGS_STORAGE_KEY] = settings.urlMappings;
    needsMigration = true;
  }
  if (hasLegacyAnime && result?.[ANIME_MAPPINGS_STORAGE_KEY] === undefined) {
    migrationPayload[ANIME_MAPPINGS_STORAGE_KEY] = settings.animeMappings;
    needsMigration = true;
  }
  if (hasLegacyPositions && result?.[OVERLAY_POSITIONS_STORAGE_KEY] === undefined) {
    migrationPayload[OVERLAY_POSITIONS_STORAGE_KEY] = settings.overlayPositions;
    needsMigration = true;
  }
  if (hasLegacyUrl || hasLegacyAnime || hasLegacyPositions) {
    migrationPayload[SETTINGS_STORAGE_KEY] = extractPreferenceSettings(settings);
    needsMigration = true;
  }

  return { settings, needsMigration, migrationPayload };
}

export async function getSettings(
  storageOverride?: SettingsStorageAreaLike | null,
): Promise<ExtensionSettings> {
  const storage = storageOverride !== undefined ? storageOverride : getBrowserStorage();
  if (!storage) {
    return {
      ...memorySettings,
      urlMappings: { ...memorySettings.urlMappings },
      animeMappings: { ...memorySettings.animeMappings },
      overlayPositions: { ...memorySettings.overlayPositions },
    };
  }

  const read = await readFromStorageArea(storage);
  if (read.needsMigration) {
    return enqueueSettingsOp(async () => {
      const latest = await readFromStorageArea(storage);
      if (latest.needsMigration) {
        try {
          await storage.set(latest.migrationPayload);
        } catch {
          // Best-effort migration: return migrated settings in memory and retry on next read.
        }
      }
      return latest.settings;
    });
  }
  return read.settings;
}

function applySettingsPatch(
  current: ExtensionSettings,
  patch: Partial<ExtensionSettings>,
): { next: ExtensionSettings; toWrite: Record<string, unknown> } {
  const prefsTouched = Object.keys(patch).some(
    (k) =>
      !MAP_SETTING_KEYS.has(k as keyof ExtensionSettings) &&
      patch[k as keyof ExtensionSettings] !== undefined,
  );
  const urlTouched = patch.urlMappings !== undefined;
  const animeTouched = patch.animeMappings !== undefined;
  const positionsTouched = patch.overlayPositions !== undefined;

  const promotedUrl = urlTouched
    ? promoteChangedEntries(current.urlMappings, patch.urlMappings!, (a, b) => a === b)
    : current.urlMappings;
  const promotedAnime = animeTouched
    ? promoteChangedEntries(current.animeMappings, patch.animeMappings!, (a, b) => a === b)
    : current.animeMappings;
  const promotedPositions = positionsTouched
    ? promoteChangedEntries(
        current.overlayPositions,
        patch.overlayPositions!,
        (a, b) => a.x === b.x && a.y === b.y,
      )
    : current.overlayPositions;

  const next = sanitizeSettings({
    ...current,
    ...patch,
    urlMappings: promotedUrl,
    animeMappings: promotedAnime,
    overlayPositions: promotedPositions,
  });

  const toWrite: Record<string, unknown> = {};
  if (prefsTouched) {
    toWrite[SETTINGS_STORAGE_KEY] = extractPreferenceSettings(next);
  }
  if (urlTouched) {
    toWrite[URL_MAPPINGS_STORAGE_KEY] = next.urlMappings;
  }
  if (animeTouched) {
    toWrite[ANIME_MAPPINGS_STORAGE_KEY] = next.animeMappings;
  }
  if (positionsTouched) {
    toWrite[OVERLAY_POSITIONS_STORAGE_KEY] = next.overlayPositions;
  }

  return { next, toWrite };
}

/**
 * Atomically reads the latest settings inside the serialized write queue, computes a patch from
 * that fresh snapshot, and writes only the touched storage bucket(s).
 */
export async function updateSettings(
  updater: (current: ExtensionSettings) => Partial<ExtensionSettings>,
  storageOverride?: SettingsStorageAreaLike | null,
): Promise<ExtensionSettings> {
  const storage = storageOverride !== undefined ? storageOverride : getBrowserStorage();
  if (!storage) {
    const snapshot: ExtensionSettings = {
      ...memorySettings,
      urlMappings: { ...memorySettings.urlMappings },
      animeMappings: { ...memorySettings.animeMappings },
      overlayPositions: { ...memorySettings.overlayPositions },
    };
    const patch = updater(snapshot);
    memorySettings = applySettingsPatch(snapshot, patch).next;
    return {
      ...memorySettings,
      urlMappings: { ...memorySettings.urlMappings },
      animeMappings: { ...memorySettings.animeMappings },
      overlayPositions: { ...memorySettings.overlayPositions },
    };
  }

  return enqueueSettingsOp(async () => {
    const currentRead = await readFromStorageArea(storage);
    const patch = updater(currentRead.settings);
    const { next, toWrite } = applySettingsPatch(currentRead.settings, patch);

    const payload: Record<string, unknown> = currentRead.needsMigration
      ? { ...currentRead.migrationPayload, ...toWrite }
      : toWrite;

    if (Object.keys(payload).length > 0) {
      await storage.set(payload);
    }

    return next;
  });
}

export async function saveSettings(
  patch: Partial<ExtensionSettings>,
  storageOverride?: SettingsStorageAreaLike | null,
): Promise<ExtensionSettings> {
  return updateSettings(() => patch, storageOverride);
}
