import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "tldraw/tldraw.css";
import "./styles.css";
import { App } from "./app";
import { HostedHome } from "./hosted-home";
import { isHosted } from "./hosted";

const root = document.getElementById("root");
if (!root)
  throw new Error("sidecanvas: #root element is missing from index.html");

createRoot(root).render(
  <StrictMode>{isHosted ? <HostedHome /> : <App />}</StrictMode>,
);
