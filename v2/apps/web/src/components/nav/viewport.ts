import { useEffect, useState } from "react";
import { shellMode, type ShellMode } from "./model";

export function useShellMode(): ShellMode | undefined {
  // CSS sets the layout immediately. Read the viewport after mounting for interactions.
  const [mode, setMode] = useState<ShellMode>();
  useEffect(() => {
    const onResize = () => setMode(shellMode(window.innerWidth));
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return mode;
}
