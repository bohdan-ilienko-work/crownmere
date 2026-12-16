import { advanceRealmBot } from "@crownmere/simulation";
import type { RealmState } from "@crownmere/simulation";

export interface BotUpdate {
  realm: RealmState;
  done: boolean;
  advanced: boolean;
}

const scope = globalThis as unknown as {
  addEventListener(type: "message", listener: (event: MessageEvent<RealmState>) => void): void;
  postMessage(update: BotUpdate): void;
};

scope.addEventListener("message", ({ data }) => {
  let realm = data;
  let lastSent = performance.now();
  for (let count = 0; count < 100; count += 1) {
    const next = advanceRealmBot(realm);
    if (next === realm) break;
    const turnChanged = next.turn !== realm.turn || next.round !== realm.round;
    realm = next;
    const now = performance.now();
    if (turnChanged || now - lastSent >= 160) {
      scope.postMessage({ realm, done: false, advanced: true });
      lastSent = now;
    }
  }
  scope.postMessage({ realm, done: true, advanced: realm !== data });
});
