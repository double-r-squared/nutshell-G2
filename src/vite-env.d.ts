/// <reference types="vite/client" />

declare module '*.txt?raw' {
  const content: string
  export default content
}

// Replaced at build time by Vite's `define` in vite.config.ts with the
// version string from app.json. Used by the bug-report dialog so the
// phone version shows up without a runtime fetch of the manifest.
declare const __APP_VERSION__: string
