import type { SVGProps } from "react";

type IconName = "brand" | "flag" | "coin" | "reserves" | "city" | "bridge" | "map" | "arrow" |
  "sword" | "spear" | "bow" | "militia" | "cavalry" | "cavalry-spear" | "cavalry-bow" | "cavalry-sword" |
  "engineer" | "ram" | "ballista" | "catapult" | "trebuchet" | "stakes" | "earthwork" | "boot" | "book" | "menu" | "check" |
  "crosshair" | "guard" | "back" | "play" | "pause" | "gate" | "close" | "inspect";

export function Icon({ name, ...props }: { name: IconName } & SVGProps<SVGSVGElement>) {
  const beetle = <path d="M3 16c1-3 3-4 6-4s5 1 7 4l2 1m-15-1c2 4 9 5 13 0M5 18l-2 3m6-2v3m5-4 3 3" />;
  const paths: Record<IconName, React.ReactNode> = {
    brand: <><path d="M4 13a8 8 0 0 1 11-7L12 12l7-1a8 8 0 1 1-15 2Z" /><path d="M17 3v4m-2-2h4M7 16h6" /></>,
    flag: <><path d="M5 21V4m1 1c5-4 8 3 14-1v11c-6 4-9-3-14 1" /></>,
    coin: <><circle cx="12" cy="12" r="8" /><path d="M12 8v8m-2-6 2-2 2 2m-4 4 2 2 2-2" /></>,
    reserves: <><path d="M12 21V7m0 7c-6 0-7-3-7-6 4 0 7 2 7 6Zm0 3c6 0 7-3 7-6-4 0-7 2-7 6Z" /><path d="M12 9c-2-2-2-5 0-7 2 2 2 5 0 7Z" /></>,
    city: <><path d="M3 21h18M5 21V8h4V5h6v3h4v13M9 8v3h6V8m-5 13v-5h4v5" /></>,
    bridge: <><path d="M2 16h20M4 16c1-5 4-7 8-7s7 2 8 7M4 11V8m16 3V8M8 11V7m8 4V7m-4 2V6" /></>,
    map: <><path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Zm6-3v15m6-12v15" /></>,
    inspect: <><path d="M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5" /><circle cx="12" cy="12" r="2" /></>,
    arrow: <><path d="M4 12h15m-6-6 6 6-6 6" /></>,
    sword: <><path d="m6 18 2-2m-5 5 3-3m0-4 4 4m-2-3L17 4l4-1-1 5-10 9" /></>,
    spear: <><path d="M4 20 17 7m-4 3 1-5 6-2-2 6-5 1Z" /></>,
    militia: <><path d="m9 16 11-13m-4 3 4-3 1 4M4 12l5-3 5 3v3c0 3-2 5-5 6-3-1-5-3-5-6v-3Zm5 1v5" /></>,
    bow: <><path d="M15 3c5 4 5 13 0 18M15 3 5 12l10 9M3 12h18m-3-3 3 3-3 3" /></>,
    cavalry: <>{beetle}<circle cx="8" cy="7" r="2" /><path d="m9 10 5 3" /></>,
    "cavalry-spear": <>{beetle}<path d="m6 11 11-5m0 0 1-3 4 1-2 3-3-1Z" /></>,
    "cavalry-bow": <>{beetle}<path d="M14 3c4 1 6 4 5 8M14 3l-2 5 7 3m-9-3 11-3" /></>,
    "cavalry-sword": <>{beetle}<path d="m12 8 4 3m-2-2L19 3l3-1-1 4-5 5" /></>,
    engineer: <><path d="m4 20 9-9m-4-5 5-4 6 6-4 5-7-7Zm6 8 5 5m-2 2 3-3" /></>,
    ram: <><path d="M3 9 8 4h8l5 5H3Zm2 0v7m11-7v7M3 16h18m-1-3h2v3m-3-7v6" /><circle cx="7" cy="19" r="2.1" /><circle cx="16" cy="19" r="2.1" /></>,
    ballista: <><path d="M3 9 7 5l5 3 5-3 4 4-9 5-9-5Zm9 6V3m-2 2 2-2 2 2m-5 9-3 6m9-6 3 6M4 20h16" /></>,
    catapult: <><path d="M3 17h18M7 16l3-7 4 7m-6-4 9-6m-2-1c1 2 4 2 5 0" /><circle cx="7" cy="19" r="2" /><circle cx="17" cy="19" r="2" /></>,
    trebuchet: <><path d="M2 21h20M6 20l5-12 5 12M8 16h6M5 11l14-7m0 0 2 5m-15 2v3m-2 0h4v4H4z" /><path d="M21 9v1" /></>,
    stakes: <><path d="M3 18h18M5 17 8 5l1 5-1 7m3 0 3-12 1 5-1 7m3 0 3-12 1 5-1 7" /></>,
    earthwork: <><path d="M2 19h20M3 17l4-7h10l4 7M7 10V7m5 3V7m5 3V7M6 17h12" /></>,
    boot: <><path d="M8 4h6v9l6 3v4H4v-5l4-2V4Z" /></>,
    book: <><path d="M4 4h15v16H6a2 2 0 0 1 0-4h13M6 4a2 2 0 0 0-2 2v12m4-9h7m-7 3h7" /></>,
    menu: <><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>,
    check: <><path d="m5 12 4 4L19 6" /></>,
    crosshair: <><circle cx="12" cy="12" r="7" /><path d="M12 2v5m0 10v5M2 12h5m10 0h5" /></>,
    guard: <><path d="M12 3 5 6v5c0 5 3 8 7 10 4-2 7-5 7-10V6l-7-3Z" /><path d="M12 7v9" /></>,
    back: <><path d="m9 6-6 6 6 6M3 12h13a4 4 0 0 1 4 4v3" /></>,
    play: <><path d="m8 5 12 7-12 7V5Z" /></>,
    pause: <><path d="M9 5v14m6-14v14" /></>,
    gate: <><path d="M3 21h18M5 21V4h4v4h6V4h4v17m-9 0v-7h4v7" /></>,
    close: <><path d="m6 6 12 12M18 6 6 18" /></>,
  };
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>{paths[name]}</svg>;
}

export function unitIcon(kind: string): IconName {
  switch (kind) {
    case "M": return "militia";
    case "P": return "spear";
    case "B": return "bow";
    case "R": return "cavalry";
    case "RS": return "cavalry-spear";
    case "RB": return "cavalry-bow";
    case "RW": return "cavalry-sword";
    case "ENG": return "engineer";
    case "S":
    case "RAM": return "ram";
    case "BAL": return "ballista";
    case "CAT": return "catapult";
    case "TREB": return "trebuchet";
    default: return "sword";
  }
}
