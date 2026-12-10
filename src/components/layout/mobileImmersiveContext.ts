import { createContext, useContext, useEffect } from 'react';

interface MobileImmersiveContextValue {
  readonly setImmersive: (active: boolean) => void;
}

export const MobileImmersiveContext = createContext<MobileImmersiveContextValue>({
  setImmersive: () => {},
});

/**
 * Marks the active screen as full-bleed immersive on mobile (hiding the global
 * mobile header and navigation bar/rail while mounted, e.g. Moises Song Studio mixer).
 */
export function useMobileImmersive(active: boolean): void {
  const { setImmersive } = useContext(MobileImmersiveContext);

  useEffect(() => {
    setImmersive(active);
    return () => setImmersive(false);
  }, [active, setImmersive]);
}
