import "@adahiya/raga-design-system/styles/global.css";

import { Toaster, TooltipProvider } from "@adahiya/raga-design-system";
import classNames from "classnames";
import React from "react";

import styles from "./app.module.scss";
import AppChrome from "./components/chrome/appChrome";
import GlobalHotkeysDialog from "./components/globalHotkeysDialog";
import LibraryLoader from "./components/library/libraryLoader";
import { appStore } from "./store/appStore";
import ExportView from "./views/export";
import LibraryView from "./views/libraryView";

interface AppProps {
  useMockData?: boolean;
}

function resolveColorScheme(preference: "auto" | "light" | "dark"): "light" | "dark" {
  if (preference !== "auto") {
    return preference;
  }
  if (typeof window === "undefined") {
    return "dark";
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export default function App({ useMockData = false }: AppProps) {
  const fontWeight = appStore.use.fontWeight();
  const userThemePreference = appStore.use.userThemePreference();
  const workspaceMode = appStore.use.workspaceMode();
  const setUseMockData = appStore.use.setUseMockData();

  // Set mock data configuration on mount
  React.useEffect(() => {
    setUseMockData(useMockData);
  }, [useMockData, setUseMockData]);

  React.useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");

    const apply = () => {
      document.documentElement.dataset.theme = resolveColorScheme(userThemePreference);
    };

    apply();

    if (userThemePreference === "auto") {
      mq.addEventListener("change", apply);
      return () => {
        mq.removeEventListener("change", apply);
      };
    }
    return undefined;
  }, [userThemePreference]);

  return (
    <TooltipProvider delayDuration={300}>
      <Toaster />
      <div
        className={classNames(styles.app, {
          [styles.fontWeightLight]: fontWeight === "light",
          [styles.fontWeightRegular]: fontWeight === "regular",
        })}
      >
        <AppChrome />
        <LibraryLoader>
          {workspaceMode === "tracks" ? <LibraryView /> : <ExportView />}
        </LibraryLoader>
        <GlobalHotkeysDialog />
      </div>
    </TooltipProvider>
  );
}
App.displayName = "App";
