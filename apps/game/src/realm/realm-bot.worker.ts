import { advanceRealmBot } from "@crownmere/simulation";
import type { RealmState } from "@crownmere/simulation";
import { observedMarches } from "./observed-marches";
import type { ObservedMarch } from "./observed-marches";

export interface BotWork {
  realm: RealmState;
  observeMarches: boolean;
}

export interface BotUpdate {
  realm: RealmState;
  done: boolean;
  advanced: boolean;
  marches?: ObservedMarch[];
  beforeMarch?: RealmState;
}

const scope = globalThis as unknown as {
  addEventListener(type: "message", listener: (event: MessageEvent<BotWork>) => void): void;
  postMessage(update: BotUpdate): void;
};

scope.addEventListener("message", ({ data }) => {
  let realm = data.realm;
  let lastReported = realm;
  let lastSent = performance.now();
  for (let count = 0; count < 100; count += 1) {
    const next = advanceRealmBot(realm);
    if (next === realm) break;
    const marches = data.observeMarches ? observedMarches(realm, next) : [];
    if (marches.length) {
      scope.postMessage({ realm: next, done: true, advanced: true, marches,
        beforeMarch: realm === lastReported ? undefined : realm });
      return;
    }
    const turnChanged = next.turn !== realm.turn || next.round !== realm.round;
    realm = next;
    const now = performance.now();
    if (turnChanged || now - lastSent >= 160) {
      scope.postMessage({ realm, done: false, advanced: true });
      lastReported = realm;
      lastSent = now;
    }
  }
  scope.postMessage({ realm, done: true, advanced: realm !== data.realm });
});
