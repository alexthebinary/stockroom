import { useEffect, useState } from "react";
import { shellMode, type ShellMode } from "./model";

export function useShellMode(): ShellMode {
  const [mode, setMode] = useState<ShellMode>(() => shellMode(typeof window === "undefined" ? 1440 : window.innerWidth));
  useEffect(() => {
    const onResize = () => setMode(shellMode(window.innerWidth));
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return mode;
}
