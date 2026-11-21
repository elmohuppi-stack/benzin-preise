import { useEffect, useState } from "react";

export const useIsWide = () => {
  const query = "(min-width: 1024px)";
  const [isWide, setIsWide] = useState(
    () => typeof window !== "undefined" && window.matchMedia(query).matches,
  );

  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setIsWide(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  return isWide;
};
