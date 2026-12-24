import "@fontsource/manrope/cyrillic-500.css";
import "@fontsource/manrope/cyrillic-700.css";
import "@fontsource/manrope/latin-500.css";
import "@fontsource/manrope/latin-700.css";
import "@fontsource/literata/cyrillic-600.css";
import "@fontsource/literata/latin-600.css";
import "./style.css";
import { createRoot } from "react-dom/client";
import { lazy, Suspense } from "react";
import { Root } from "./realm/Root";

const search = new URLSearchParams(location.search);
const Lab = lazy(() => import("./realm/PerformanceLab").then(({ PerformanceLab }) => ({ default: PerformanceLab })));
const Willow = lazy(() => import("./App").then(({ App }) => ({ default: App })));
createRoot(document.getElementById("root")!).render(
  <Suspense fallback={<div className="map-banner">Opening the map…</div>}>
    {search.has("lab") ? <Lab /> : search.get("scenario") === "willow" ? <Willow /> : <Root />}
  </Suspense>,
);
