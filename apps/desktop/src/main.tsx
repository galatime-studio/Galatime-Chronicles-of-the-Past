import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles/globals.css";
import "./i18n/config"; // Initialize i18n
import { GameProvider } from "./context/GameContext";
import { FocusNavigationProvider } from "./context/FocusNavigationContext";


ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <GameProvider>
      <FocusNavigationProvider>
        <App />
      </FocusNavigationProvider>
    </GameProvider>
  </React.StrictMode>,
);
