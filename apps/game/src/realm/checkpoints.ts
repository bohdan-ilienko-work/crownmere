import { worldTerrainVersion } from "@crownmere/simulation";
import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";

type Slot = 0 | 1;
interface RecordHeader {
  format: number;
  map: string;
  rules: number;
  sequence: number;
  time: number;
  length: number;
  hash: number;
  body: string;
}

export interface Checkpoint<T> {
  value: T;
  time: number;
}

const databaseName = "crownmere-campaign";
let database: Promise<IDBDatabase> | undefined;
const directory = "campaign";
const supported = { format: 1, map: worldTerrainVersion, rules: 1 };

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

export function createCheckpointStore<T>(validate: (value: unknown) => value is T) {
  let sequence = 0;
  let queue: Promise<unknown> = Promise.resolve();

  function decode(raw: string | undefined) {
    if (!raw) return null;
    try {
      const record = JSON.parse(raw) as RecordHeader;
      if (record.format !== supported.format || record.map !== supported.map || record.rules !== supported.rules
        || !Number.isSafeInteger(record.sequence) || record.sequence < 1 || typeof record.body !== "string"
        || record.length !== record.body.length || digest(record.body) !== record.hash) return null;
      const value: unknown = JSON.parse(record.body);
      return validate(value) ? { value, time: record.time, sequence: record.sequence } : null;
    } catch {
      return null;
    }
  }

  return {
    async read(): Promise<Checkpoint<T> | null> {
      const records = (await Promise.all([readSlot(0), readSlot(1)])).map(decode);
      const newest = records.filter((record) => record !== null).sort((a, b) => b.sequence - a.sequence)[0];
      sequence = newest?.sequence ?? 0;
      return newest ? { value: newest.value, time: newest.time } : null;
    },
    write(value: T): Promise<number> {
      const body = JSON.stringify(value);
      const pending = queue.catch(() => undefined).then(async () => {
        const next = sequence + 1;
        const slot = (next % 2) as Slot;
        const time = Date.now();
        const record: RecordHeader = { ...supported, sequence: next, time, length: body.length, hash: digest(body), body };
        await writeSlot(slot, JSON.stringify(record));
        if (decode(await readSlot(slot))?.sequence !== next) throw new Error("Сохранение не прошло проверку.");
        sequence = next;
        return time;
      });
      queue = pending;
      return pending;
    },
  };
}
