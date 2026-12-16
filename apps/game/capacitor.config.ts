import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "game.crownmere",
  appName: "Коронный плёс",
  webDir: "dist",
  backgroundColor: "#102524",
  ios: { contentInset: "never" },
  android: { allowMixedContent: false },
};

export default config;
