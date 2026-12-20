import envoys from "../assets/envoys.webp";

export function EnvoyPortrait({ id, className = "" }: { id: number; className?: string }) {
  // The atlas follows the six faction ids, with three envoys per row.
  const index = id - 1;
  return <span aria-hidden="true" className={`envoy-portrait ${className}`} style={{
    display: "block", aspectRatio: "1", backgroundImage: `url(${envoys})`, backgroundSize: "300% 200%",
    backgroundPosition: `${index % 3 * 50}% ${Math.floor(index / 3) * 100}%`,
  }} />;
}
