// The contract between the preload script and the renderer. Both sides import
// this file, so it must stay free of Node and DOM specifics.

export interface AppInfo {
  version: string
}

export interface MinlayApi {
  getAppInfo(): Promise<AppInfo>
}
