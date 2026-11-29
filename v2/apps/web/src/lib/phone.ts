import { useMediaQuery } from "@mantine/hooks";

export function usePhone() {
  return useMediaQuery("(max-width: 640px)");
}
