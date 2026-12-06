import type { SingleplayerMode } from "./singleplayer";
import type { SkinState } from "./skin-state";

export interface HomeOptions {
  readonly sprint: { readonly resetOnFinesseFault: boolean; readonly soundOnFinesseFault: boolean };
  readonly zen: { readonly soundOnFinesseFault: boolean };
}

export type HomeOptionChange =
  | { mode: "sprint"; option: keyof HomeOptions["sprint"]; checked: boolean }
  | { mode: "zen"; option: keyof HomeOptions["zen"]; checked: boolean };

export interface HomePreferences {
  getSnapshot(): HomeOptions;
  setOption(change: HomeOptionChange): void;
  subscribe(listener: (options: HomeOptions) => void): () => void;
}

export interface HomeActions {
  chooseMode(mode: SingleplayerMode): void | Promise<void>;
  openEditor(): void | Promise<void>;
  openArena(): void | Promise<void>;
}

export interface HomeScreenProps {
  preferences: HomePreferences;
  actions: HomeActions;
  skins: Pick<SkinState, "loaded" | "subscribeLoaded">;
}

export interface MountedHomeScreen {
  focusHeading(): void;
  dispose(): void;
}

export function createHomePreferences(
  storage: () => Pick<Storage, "getItem" | "setItem">,
): HomePreferences {
  function read(key: string): boolean {
    try { return storage().getItem(key) === "true"; }
    catch { return false; }
  }

  let options: HomeOptions = {
    sprint: {
      resetOnFinesseFault: read("42tris.sprint.resetOnFinesseFault"),
      soundOnFinesseFault: read("42tris.sprint.soundOnFinesseFault"),
    },
    zen: { soundOnFinesseFault: read("42tris.zen.soundOnFinesseFault") },
  };
  const listeners = new Set<(options: HomeOptions) => void>();

  return {
    getSnapshot: () => options,
    setOption(change) {
      if (change.mode === "sprint") {
        if (options.sprint[change.option] === change.checked) return;
        options = { ...options, sprint: { ...options.sprint, [change.option]: change.checked } };
      } else {
        if (options.zen[change.option] === change.checked) return;
        options = { ...options, zen: { ...options.zen, [change.option]: change.checked } };
      }
      try { storage().setItem(`42tris.${change.mode}.${change.option}`, String(change.checked)); }
      catch { /* keep the in-memory preference */ }
      for (const listener of listeners) listener(options);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
