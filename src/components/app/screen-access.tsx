"use client";

import { createContext, useContext } from "react";

/**
 * The screens the member can open in this company, resolved on the server (module installed + access template +
 * rollout: the app shell's `navScreens`). For client components that appear inside several screens and lead to
 * another one, like the WhatsApp button that opens Conversas: they hide themselves instead of offering a click
 * that the server action would refuse. The server actions still check; this is only about what is shown.
 */
const ScreenAccess = createContext<readonly string[] | null>(null);

export function ScreenAccessProvider({ screens, children }: { screens: readonly string[]; children: React.ReactNode }) {
  return <ScreenAccess.Provider value={screens}>{children}</ScreenAccess.Provider>;
}

/** Whether the member can open `screen`. Outside the app shell (no provider) it leaves the decision to the server. */
export function useCanOpenScreen(screen: string): boolean {
  const screens = useContext(ScreenAccess);
  return screens === null || screens.includes(screen);
}
