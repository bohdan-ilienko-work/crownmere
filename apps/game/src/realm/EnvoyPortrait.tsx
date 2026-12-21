import { realmUprisingIdentity } from "@crownmere/simulation";
import envoys from "../assets/envoys.webp";
import { factionColor } from "./ui";

const individual = import.meta.glob<string>("../assets/faction-art/*-envoy.webp", {
  query: "?url", import: "default", eager: true,
});

export function EnvoyPortrait({ id, className = "" }: { id: number; className?: string }) {
  const ancestor = realmUprisingIdentity(id)?.ancestry ?? id;
  const portrait = individual[`../assets/faction-art/${ancestor}-envoy.webp`];
  if (portrait) return <span aria-hidden="true" className={`envoy-portrait ${className}`} style={{
    display: "block", aspectRatio: "1", backgroundImage: `url(${portrait})`, backgroundSize: "cover", backgroundPosition: "center",
  }} />;
  if (ancestor < 1 || ancestor > 6) return <span aria-hidden="true" className={`envoy-portrait ${className}`}
    style={{ display: "block", aspectRatio: "1", backgroundColor: factionColor(id) }} />;
  // The original atlas follows the first six faction ids.
  const index = ancestor - 1;
  return <span aria-hidden="true" className={`envoy-portrait ${className}`} style={{
    display: "block", aspectRatio: "1", backgroundImage: `url(${envoys})`, backgroundSize: "300% 200%",
    backgroundPosition: `${index % 3 * 50}% ${Math.floor(index / 3) * 100}%`,
  }} />;
}
