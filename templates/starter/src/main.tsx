import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { VisualNovel } from "./visualnovel";

const container = document.getElementById("root");
if (container === null) {
  throw new Error('No se encontró el elemento "#root" en index.html');
}

createRoot(container).render(
  <StrictMode>
    <VisualNovel />
  </StrictMode>,
);
