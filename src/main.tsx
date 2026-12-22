import { ConvexProvider, ConvexReactClient } from "convex/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/young-serif/latin-400.css";
import "@fontsource-variable/atkinson-hyperlegible-next/wght.css";
import "@fontsource/kalam/latin-400.css";
import "./index.css";
import { App } from "./App";
import { reportError, startReports } from "./report";

startReports();

function onError(error: unknown) {
  console.error(error);
  reportError(error);
}

// The part after the "#" says which visit or film this is, so a new one is a new page.
addEventListener("hashchange", () => location.reload());

const convex = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL);

createRoot(document.getElementById("root")!, {
  onUncaughtError: onError,
  onCaughtError: onError,
}).render(
  <StrictMode>
    <ConvexProvider client={convex}>
      <App />
    </ConvexProvider>
  </StrictMode>,
);
