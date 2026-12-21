import { worldTerrainVersion } from "@crownmere/simulation";
import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";

type Slot = number | string;
type Versions = { format: number; map: string; rules: number };

export interface CampaignIdentity {
  id: string;
  name: string;
  startedAt: number;
}

export interface CampaignSaveSummary {
  id: string;
  campaignId: string;
  kind: "auto" | "manual";
  name: string;
  label?: string;
  player: number;
  round: number;
  cities: number;
  startedAt: number;
  time: number;
}

interface RecordHeader extends Versions {
  sequence: number;
  time: number;
  length: number;
  hash: number;
  mode?: "campaign" | "battle";
  encounterId?: string;
  backupSlot?: string;
  summary?: CampaignSaveSummary;
  recovered?: boolean;
  body: string;
}

export interface Checkpoint<T> {
  value: T;
  time: number;
  recovered?: boolean;
}

interface CheckpointOptions<T> {
  validate(value: unknown): value is T;
  encounter(value: T): string | undefined;
  campaignId?(value: T): string | undefined;
  identify(value: T): CampaignIdentity | undefined;
  adopt(value: T, identity: CampaignIdentity): T;
  describe(value: T): Pick<CampaignSaveSummary, "player" | "round" | "cities">;
  defaultName(value: T): string;
  migrate(value: T, previous: Versions): T | null;
}

type LoadIssue = "damaged" | "incompatible";
export type ReadResult<T> =
  | { kind: "loaded"; checkpoint: Checkpoint<T> }
  | { kind: "empty" | LoadIssue };

interface CheckpointStorage {
  read(slot: Slot): Promise<string | undefined>;
  write(slot: Slot, value: string): Promise<void>;
  keys(): Promise<Slot[]>;
}

const databaseName = "crownmere-campaign";
let database: Promise<IDBDatabase> | undefined;
const directory = "campaign";
const supported: Versions = { format: 1, map: worldTerrainVersion, rules: 4 };
const legacyMarker = "legacy-imported";
const keyPart = (id: string) => encodeURIComponent(id).replaceAll(".", "%2E");
const autoId = (id: string) => `auto.${keyPart(id)}`;
const encounterSlot = (campaignId: string, encounterId: string) => `encounter.${keyPart(campaignId)}.${keyPart(encounterId)}`;
const autoPattern = /^(auto\.[^.\/\\]+)\.[01]$/;
const manualPattern = /^manual\.[^.\/\\]+\.[a-z0-9-]+$/i;
const autoSlots = (id: string) => [`${id}.0`, `${id}.1`];
const checkpointId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function digest(body: string) {
  let hash = 2166136261;
  for (let index = 0; index < body.length; index += 1) {
    hash = Math.imul(hash ^ body.charCodeAt(index), 16777619);
  }
  return hash >>> 0;
}

function openDatabase() {
  database ??= new Promise((resolve, reject) => {
    const opening = indexedDB.open(databaseName, 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore("records");
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => {
      database = undefined;
      reject(opening.error);
    };
  });
  return database;
}

const storage: CheckpointStorage = {
  async read(slot) {
    if (Capacitor.isNativePlatform()) {
      try {
        const file = await Filesystem.readFile({
          path: `${directory}/${slot}.json`, directory: Directory.Data, encoding: Encoding.UTF8,
        });
        return typeof file.data === "string" ? file.data : await file.data.text();
      } catch {
        return undefined;
      }
    }
    const store = (await openDatabase()).transaction("records").objectStore("records");
    return new Promise((resolve, reject) => {
      const reading = store.get(slot);
      reading.onsuccess = () => resolve(reading.result);
      reading.onerror = () => reject(reading.error);
    });
  },

  async write(slot, value) {
    if (Capacitor.isNativePlatform()) {
      await Filesystem.writeFile({
        path: `${directory}/${slot}.json`, directory: Directory.Data, encoding: Encoding.UTF8, recursive: true, data: value,
      });
      return;
    }
    const transaction = (await openDatabase()).transaction("records", "readwrite");
    return new Promise<void>((resolve, reject) => {
      transaction.objectStore("records").put(value, slot);
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
      transaction.onerror = () => reject(transaction.error);
    });
  },

  async keys() {
    if (Capacitor.isNativePlatform()) {
      try {
        const { files } = await Filesystem.readdir({ path: directory, directory: Directory.Data });
        return files.filter(({ name, type }) => type === "file" && name.endsWith(".json")).map(({ name }) => name.slice(0, -5));
      } catch {
        return [];
      }
    }
    const store = (await openDatabase()).transaction("records").objectStore("records");
    return new Promise((resolve, reject) => {
      const reading = store.getAllKeys();
      reading.onsuccess = () => resolve(reading.result.filter((key): key is Slot => typeof key === "string" || typeof key === "number"));
      reading.onerror = () => reject(reading.error);
    });
  },
};

function readHeader(raw: string | undefined): RecordHeader | null {
  if (!raw) return null;
  try {
    const record = JSON.parse(raw) as RecordHeader;
    if (!Number.isSafeInteger(record.format) || !Number.isSafeInteger(record.rules) || typeof record.map !== "string"
      || !Number.isSafeInteger(record.sequence) || record.sequence < 1 || !Number.isSafeInteger(record.time)
      || typeof record.body !== "string" || record.length !== record.body.length || digest(record.body) !== record.hash) return null;
    return record;
  } catch {
    return null;
  }
}

function exactVersion(record: Versions): boolean {
  return record.format === supported.format && record.map === supported.map && record.rules === supported.rules;
}

function buildRecord(body: string, sequence: number, time: number, mode: RecordHeader["mode"], extra: {
  encounterId?: string; backupSlot?: string; summary?: CampaignSaveSummary; recovered?: boolean;
} = {}): RecordHeader {
  return { ...supported, sequence, time, length: body.length, hash: digest(body), body, mode, ...extra };
}

function slotId(slot: Slot): string[] {
  if (typeof slot !== "string") return [];
  const auto = slot.match(autoPattern);
  if (auto) return [auto[1]];
  return manualPattern.test(slot) ? [slot] : [];
}

function readSummary(record: RecordHeader, id: string): CampaignSaveSummary | undefined {
  const item = record.summary;
  if (!item || item.id !== id || typeof item.campaignId !== "string" || !item.campaignId
    || typeof item.name !== "string" || !Number.isSafeInteger(item.startedAt)
    || item.label !== undefined && typeof item.label !== "string"
    || ![item.player, item.round, item.cities].every(Number.isSafeInteger) || item.time !== record.time) return;
  if (item.kind === "auto" && autoId(item.campaignId) === id
    || item.kind === "manual" && manualPattern.test(id) && id.startsWith(`manual.${keyPart(item.campaignId)}.`)) return item;
}

function scopedBackupSlot(record: RecordHeader, campaignId: string, battle: string) {
  const prefix = `${encounterSlot(campaignId, battle)}.`;
  const slot = record.backupSlot;
  return typeof slot === "string" && slot.startsWith(prefix) && /^[a-z0-9-]+$/i.test(slot.slice(prefix.length))
    ? slot : undefined;
}

export function createCheckpointStore<T>(options: CheckpointOptions<T>, backend = storage) {
  const sequences = new Map<string, number>();
  const activeBackups = new Map<string, string>();
  let queue: Promise<unknown> = Promise.resolve();
  let lastWrite = 0;

  function serialize<R>(work: () => Promise<R>): Promise<R> {
    const pending = queue.catch(() => undefined).then(work);
    queue = pending;
    return pending;
  }

  function payload(record: RecordHeader): T | null {
    if (record.format !== supported.format) return null;
    try {
      const value: unknown = JSON.parse(record.body);
      return options.validate(value) ? value : null;
    } catch {
      return null;
    }
  }

  const snapshotId = (value: T) => options.identify(value)?.id ?? options.campaignId?.(value);

  function capture(value: T) {
    const identity = options.identify(value);
    if (!identity) throw new Error("У кампании нет идентификатора.");
    return { identity: { ...identity }, details: options.describe(value), body: JSON.stringify(value), battle: options.encounter(value) };
  }

  function timestamp() {
    lastWrite = Math.max(lastWrite + 1, Date.now());
    return lastWrite;
  }

  async function verifiedWrite(slot: Slot, value: RecordHeader) {
    const serialized = JSON.stringify(value);
    await backend.write(slot, serialized);
    if (await backend.read(slot) !== serialized) throw new Error("Сохранение не прошло проверку.");
  }

  async function candidates(slots: Slot[]) {
    const raw = await Promise.all(slots.map((slot) => backend.read(slot)));
    return {
      found: raw.some((item) => item !== undefined),
      records: raw.map(readHeader).filter((entry) => entry !== null).sort((a, b) => b.sequence - a.sequence),
    };
  }

  function compatibleBackup(backup: RecordHeader, campaignId: string, battle: string) {
    const previous = payload(backup);
    if (previous === null || snapshotId(previous) !== campaignId || backup.encounterId !== battle
      || options.encounter(previous)) return null;
    return exactVersion(backup) ? previous : options.migrate(previous, backup);
  }

  async function loadRecord(record: RecordHeader, getBackup: (campaignId: string, battle: string) => Promise<RecordHeader | null>): Promise<ReadResult<T>> {
    const value = payload(record);
    if (value === null) return { kind: exactVersion(record) ? "damaged" : "incompatible" };
    if (exactVersion(record)) return { kind: "loaded", checkpoint: { value, time: record.time, recovered: record.recovered } };
    const battle = options.encounter(value);
    if (!battle) {
      const migrated = options.migrate(value, record);
      return migrated === null ? { kind: "incompatible" } : { kind: "loaded", checkpoint: { value: migrated, time: record.time } };
    }
    const campaignId = snapshotId(value);
    const backup = campaignId ? await getBackup(campaignId, battle) : null;
    const recovered = campaignId && backup ? compatibleBackup(backup, campaignId, battle) : null;
    return backup && recovered !== null ? { kind: "loaded", checkpoint: { value: recovered, time: backup.time, recovered: true } }
      : { kind: "incompatible" };
  }

  async function importLegacy(): Promise<LoadIssue | null> {
    if (await backend.read(legacyMarker) === "1") return null;
    const { found, records } = await candidates([0, 1]);
    if (!found) return null;
    const groups = new Map<string | undefined, RecordHeader[]>();
    for (const candidate of records) {
      const value = payload(candidate);
      const campaignId = value === null ? undefined : snapshotId(value);
      const group = groups.get(campaignId);
      if (group) group.push(candidate);
      else groups.set(campaignId, [candidate]);
    }

    const backup = readHeader(await backend.read("before-encounter"));
    let issue: LoadIssue = "damaged";
    let imported = false;
    for (const [campaignId, group] of groups) {
      for (const candidate of group) {
        const result = await loadRecord(candidate, async () => backup);
        if (result.kind !== "loaded") {
          if (result.kind === "incompatible") issue = result.kind;
          continue;
        }
        const { value, time, recovered } = result.checkpoint;
        const identity = options.identify(value) ?? {
          id: campaignId ?? `legacy-${candidate.time}-${candidate.hash}`,
          name: options.defaultName(value),
          startedAt: Math.min(time, ...group.map((item) => item.time)),
        };
        const id = autoId(identity.id);
        if (!(await candidates(autoSlots(id))).found) {
          const adopted = options.adopt(value, identity);
          const battle = options.encounter(adopted);
          let backupSlot: string | undefined;
          if (backup && battle && compatibleBackup(backup, identity.id, battle) !== null) {
            backupSlot = `${encounterSlot(identity.id, battle)}.${checkpointId()}`;
            await verifiedWrite(backupSlot, backup);
          }
          const summary: CampaignSaveSummary = {
            id, campaignId: identity.id, kind: "auto", name: identity.name, startedAt: identity.startedAt, time,
            ...options.describe(adopted),
          };
          const written = buildRecord(JSON.stringify(adopted), 1, time, battle ? "battle" : "campaign", { summary, recovered, backupSlot });
          await verifiedWrite(autoSlots(id)[1], written);
          sequences.set(id, 1);
        }
        imported = true;
        break;
      }
    }
    if (!imported) return issue;
    await backend.write(legacyMarker, "1");
    return null;
  }

  async function inspect(id: string, select = false): Promise<{ result: ReadResult<T>; summary?: CampaignSaveSummary }> {
    const automatic = id.startsWith("auto.") && autoPattern.test(`${id}.0`);
    if (!automatic && !manualPattern.test(id)) return { result: { kind: "empty" } };
    const { found, records } = await candidates(automatic ? autoSlots(id) : [id]);
    let issue: LoadIssue = "damaged";
    for (const candidate of records) {
      const summary = readSummary(candidate, id);
      if (!summary) continue;
      const result = await loadRecord(candidate, async (campaignId, battle) => {
        const slot = scopedBackupSlot(candidate, campaignId, battle);
        return slot ? readHeader(await backend.read(slot)) : null;
      });
      if (result.kind === "loaded" && snapshotId(result.checkpoint.value) === summary.campaignId) {
        const { value } = result.checkpoint;
        if (!options.identify(value)) {
          result.checkpoint.value = options.adopt(value, {
            id: summary.campaignId, name: summary.name, startedAt: summary.startedAt,
          });
        }
        if (automatic) sequences.set(id, candidate.sequence);
        const battle = options.encounter(result.checkpoint.value);
        if (select && battle) {
          const scoped = encounterSlot(summary.campaignId, battle);
          const slot = scopedBackupSlot(candidate, summary.campaignId, battle);
          if (slot) activeBackups.set(scoped, slot);
          else activeBackups.delete(scoped);
        }
        return { result, summary };
      }
      if (result.kind === "incompatible") issue = result.kind;
    }
    return { result: { kind: found ? issue : "empty" } };
  }

  return {
    list(): Promise<{ saves: CampaignSaveSummary[]; issue: LoadIssue | null }> {
      return serialize(async () => {
        let issue = await importLegacy();
        const ids = new Set((await backend.keys()).flatMap(slotId));
        const saves: CampaignSaveSummary[] = [];
        for (const id of ids) {
          const { result, summary } = await inspect(id);
          if (summary) {
            lastWrite = Math.max(lastWrite, summary.time);
            saves.push(summary);
          } else if (result.kind === "damaged" || result.kind === "incompatible") {
            issue ??= result.kind;
          }
        }
        saves.sort((a, b) => b.time - a.time);
        return { saves, issue };
      });
    },

    read(id: string): Promise<ReadResult<T>> {
      return serialize(async () => (await inspect(id, true)).result);
    },

    async beforeEncounter(value: T, encounterId: string): Promise<void> {
      const { identity, body } = capture(value);
      const scope = encounterSlot(identity.id, encounterId);
      const slot = `${scope}.${checkpointId()}`;
      return serialize(async () => {
        await verifiedWrite(slot, buildRecord(body, 1, timestamp(), "campaign", { encounterId }));
        activeBackups.set(scope, slot);
      });
    },

    async write(value: T): Promise<CampaignSaveSummary> {
      const { identity, details, body, battle } = capture(value);
      const id = autoId(identity.id);
      return serialize(async () => {
        if (!sequences.has(id)) await inspect(id);
        const previous = sequences.get(id) ?? 0;
        const next = previous + 1;
        const time = timestamp();
        const summary: CampaignSaveSummary = {
          id, campaignId: identity.id, kind: "auto", name: identity.name, startedAt: identity.startedAt, time, ...details,
        };
        const backupSlot = battle ? activeBackups.get(encounterSlot(identity.id, battle)) : undefined;
        await verifiedWrite(autoSlots(id)[next % 2], buildRecord(body, next, time, battle ? "battle" : "campaign", { summary, backupSlot }));
        sequences.set(id, next);
        return summary;
      });
    },

    async writeManual(value: T, name?: string): Promise<CampaignSaveSummary> {
      const { identity, details, body, battle } = capture(value);
      const id = `manual.${keyPart(identity.id)}.${checkpointId()}`;
      const label = name?.trim().slice(0, 80) || undefined;
      return serialize(async () => {
        const time = timestamp();
        const summary: CampaignSaveSummary = {
          id, campaignId: identity.id, kind: "manual", name: identity.name, label, startedAt: identity.startedAt, time, ...details,
        };
        const backupSlot = battle ? activeBackups.get(encounterSlot(identity.id, battle)) : undefined;
        await verifiedWrite(id, buildRecord(body, 1, time, battle ? "battle" : "campaign", { summary, backupSlot }));
        return summary;
      });
    },
  };
}
