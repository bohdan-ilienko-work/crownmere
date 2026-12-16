import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import type { BattleState, Campaign } from "@crownmere/simulation";

export interface GameSnapshot {
  campaign: Campaign;
  battle: BattleState | null;
  phase: "deployment" | "active" | null;
  automated?: boolean;
}

interface Slot {
  version: 1;
  sequence: number;
  writtenAt: number;
  checksum: string;
  payload: string;
}

const slots = [0, 1] as const;
type SlotIndex = (typeof slots)[number];
const native = Capacitor.isNativePlatform();
let sequence = 0;
let queue: Promise<unknown> = Promise.resolve();
let database: Promise<IDBDatabase> | undefined;

function db(): Promise<IDBDatabase> {
  if (database) return database;
  database = new Promise((resolve, reject) => {
    const request = indexedDB.open("crownmere", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("saves");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database;
}

async function getSlot(index: SlotIndex): Promise<string | undefined> {
  if (native) {
    try {
      const file = await Filesystem.readFile({
        path: `crownmere-${index}.json`, directory: Directory.Data, encoding: Encoding.UTF8,
      });
      return typeof file.data === "string" ? file.data : await file.data.text();
    } catch {
      return undefined;
    }
  }
  const store = (await db()).transaction("saves").objectStore("saves");
  return new Promise((resolve, reject) => {
    const request = store.get(index);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function setSlot(index: SlotIndex, raw: string): Promise<void> {
  if (native) {
    await Filesystem.writeFile({
      path: `crownmere-${index}.json`, directory: Directory.Data, encoding: Encoding.UTF8, data: raw,
    });
    return;
  }
  const transaction = (await db()).transaction("saves", "readwrite");
  return new Promise((resolve, reject) => {
    transaction.objectStore("saves").put(raw, index);
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    transaction.onerror = () => reject(transaction.error);
  });
}

function checksum(payload: string): string {
  let hash = 2166136261;
  for (let index = 0; index < payload.length; index++) {
    hash = Math.imul(hash ^ payload.charCodeAt(index), 16777619);
  }
  return (hash >>> 0).toString(16);
}

function decode(raw: string | undefined) {
  if (!raw) return null;
  try {
    const slot = JSON.parse(raw) as Slot;
    if (slot.version !== 1 || !Number.isSafeInteger(slot.sequence) || checksum(slot.payload) !== slot.checksum) return null;
    const game = JSON.parse(slot.payload) as GameSnapshot;
    if (!Array.isArray(game.campaign?.units) || !Array.isArray(game.campaign.cities) || game.campaign.round < 1) return null;
    if (game.battle && game.battle.id !== game.campaign.encounter?.spec.id) return null;
    return { slot, game };
  } catch {
    return null;
  }
}

export async function readGame() {
  const values = await Promise.all(slots.map(getSlot));
  const records = values.map(decode);
  const newest = records.reduce<typeof records[number]>((latest, item) =>
    item && (!latest || item.slot.sequence > latest.slot.sequence) ? item : latest, null,
  );
  sequence = newest?.slot.sequence ?? 0;
  return newest ? { game: newest.game, time: newest.slot.writtenAt } : null;
}

export function saveGame(game: GameSnapshot): Promise<number> {
  const payload = JSON.stringify(game);
  const pending = queue.catch(() => undefined).then(async () => {
    const next = sequence + 1;
    const writtenAt = Date.now();
    const slot: Slot = { version: 1, sequence: next, writtenAt, checksum: checksum(payload), payload };
    const index = slots[next % slots.length];
    await setSlot(index, JSON.stringify(slot));
    if (decode(await getSlot(index))?.slot.sequence !== next) throw new Error("Проверка сохранения не пройдена.");
    sequence = next;
    return writtenAt;
  });
  queue = pending;
  return pending;
}
