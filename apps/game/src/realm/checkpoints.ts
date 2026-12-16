import { worldTerrainVersion } from "@crownmere/simulation";
import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";

type Slot = 0 | 1 | "before-encounter";
type Versions = { format: number; map: string; rules: number };

interface RecordHeader extends Versions {
  sequence: number;
  time: number;
  length: number;
  hash: number;
  mode?: "campaign" | "battle";
  encounterId?: string;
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
  campaignId(value: T): string | undefined;
  migrate(value: T, previous: Versions): T | null;
}

type ReadResult<T> =
  | { kind: "loaded"; checkpoint: Checkpoint<T> }
  | { kind: "empty" | "damaged" | "incompatible" };

const databaseName = "crownmere-campaign";
let database: Promise<IDBDatabase> | undefined;
const directory = "campaign";
const supported: Versions = { format: 1, map: worldTerrainVersion, rules: 1 };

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
    opening.onerror = () => reject(opening.error);
  });
  return database;
}

async function readSlot(slot: Slot): Promise<string | undefined> {
  if (Capacitor.isNativePlatform()) {
    try {
      const file = await Filesystem.readFile({
        path: `${directory}/${slot}.json`,
        directory: Directory.Data,
        encoding: Encoding.UTF8,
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
}

async function writeSlot(slot: Slot, value: string) {
  if (Capacitor.isNativePlatform()) {
    await Filesystem.writeFile({
      path: `${directory}/${slot}.json`,
      directory: Directory.Data,
      encoding: Encoding.UTF8,
      recursive: true,
      data: value,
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
}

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

export function createCheckpointStore<T>(options: CheckpointOptions<T>) {
  let sequence = 0;
  let queue: Promise<unknown> = Promise.resolve();

  function payload(record: RecordHeader): T | null {
    if (record.format !== supported.format) return null;
    try {
      const value: unknown = JSON.parse(record.body);
      return options.validate(value) ? value : null;
    } catch {
      return null;
    }
  }

  function record(body: string, mode: RecordHeader["mode"], at: number, encounterId?: string): RecordHeader {
    return { ...supported, sequence: at, time: Date.now(), length: body.length, hash: digest(body), body, mode, encounterId };
  }

  async function verifiedWrite(slot: Slot, value: RecordHeader) {
    await writeSlot(slot, JSON.stringify(value));
    const updated = readHeader(await readSlot(slot));
    if (updated?.sequence !== value.sequence || updated.hash !== value.hash || updated.encounterId !== value.encounterId) {
      throw new Error("Сохранение не прошло проверку.");
    }
  }

  return {
    async read(): Promise<ReadResult<T>> {
      const slots = await Promise.all([readSlot(0), readSlot(1)]);
      const records = slots.map(readHeader).filter((entry) => entry !== null).sort((a, b) => b.sequence - a.sequence);
      const newest = records[0];
      if (!newest) return { kind: slots.some(Boolean) ? "damaged" : "empty" };
      sequence = newest.sequence;
      for (const candidate of records) {
        const value = payload(candidate);
        if (!value) {
          if (!exactVersion(candidate)) return { kind: "incompatible" };
          continue;
        }
        if (exactVersion(candidate)) return { kind: "loaded", checkpoint: { value, time: candidate.time } };
        const battleId = options.encounter(value);
        if (!battleId) {
          const migrated = options.migrate(value, candidate);
          return migrated ? { kind: "loaded", checkpoint: { value: migrated, time: candidate.time } } : { kind: "incompatible" };
        }
        const backup = readHeader(await readSlot("before-encounter"));
        const previous = backup ? payload(backup) : null;
        const id = options.campaignId(value);
        if (!backup || !previous || !id || options.campaignId(previous) !== id || backup.encounterId !== battleId
          || options.encounter(previous)) return { kind: "incompatible" };
        const recovered = exactVersion(backup) ? previous : options.migrate(previous, backup);
        return recovered
          ? { kind: "loaded", checkpoint: { value: recovered, time: backup.time, recovered: true } }
          : { kind: "incompatible" };
      }
      return { kind: "damaged" };
    },

    beforeEncounter(value: T, encounterId: string): Promise<void> {
      const body = JSON.stringify(value);
      const pending = queue.catch(() => undefined).then(() => verifiedWrite(
        "before-encounter", record(body, "campaign", Math.max(sequence, 1), encounterId),
      ));
      queue = pending;
      return pending;
    },

    write(value: T): Promise<number> {
      const body = JSON.stringify(value);
      const battle = options.encounter(value);
      const pending = queue.catch(() => undefined).then(async () => {
        const next = sequence + 1;
        const saved = record(body, battle ? "battle" : "campaign", next);
        await verifiedWrite((next % 2) as 0 | 1, saved);
        sequence = next;
        return saved.time;
      });
      queue = pending;
      return pending;
    },
  };
}
