import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "game.crownmere",
  appName: "Crownmere",
  webDir: "dist",
  backgroundColor: "#102524",
  ios: { contentInset: "never" },
  android: { allowMixedContent: false },
};

export default config;
