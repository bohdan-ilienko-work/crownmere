import { runRealmBots } from "@crownmere/simulation";
import type { RealmState } from "@crownmere/simulation";

const scope = globalThis as unknown as {
  addEventListener(type: "message", listener: (event: MessageEvent<RealmState>) => void): void;
  postMessage(state: RealmState): void;
};

scope.addEventListener("message", ({ data }) => {
  scope.postMessage(runRealmBots(data));
});
