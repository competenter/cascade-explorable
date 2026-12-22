declare module "gods-eye-view/application" {
  type Phase = "scene" | "controls" | "data" | "tools";
  type State = { readonly status: "created" | "starting" | "ready" | "destroying" | "destroyed" | "failed"; readonly phase: Phase | null };
  type Context = { signal: AbortSignal; defer: (cleanup: () => void | Promise<void>) => void; scene?: any; controls?: any; data?: any };
  export function createApplication(constructors: {
    createScene(context: Context): unknown | Promise<unknown>;
    createControls(context: Context): unknown | Promise<unknown>;
    createData(context: Context): unknown | Promise<unknown>;
    createTools(context: Context): unknown | Promise<unknown>;
  }): {
    start(): Promise<{ scene: any; controls: any; data: any; tools: any }>;
    destroy(): Promise<void>;
    getState(): State;
  };
}

declare module "gods-eye-view/application/viewer" {
  import type { Viewer } from "cesium";
  export function createApplicationViewer(options: { container: HTMLElement; creditContainer: HTMLElement }): Viewer;
}
