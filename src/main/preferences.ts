import Store from 'electron-store';

export interface Preferences {
  pageWidth: number;
  lineHeight: number;
  paragraphSpacing: number;
  listMarkerGap: number;
  topPadding: number;
  heading1Scale: number;
  heading2Scale: number;
  heading3Scale: number;
  heading1MarginTop: number;
  heading1MarginBottom: number;
  heading2MarginTop: number;
  heading2MarginBottom: number;
  heading3MarginTop: number;
  heading3MarginBottom: number;
  codeWrap: boolean;
}

const DEFAULTS: Preferences = {
  pageWidth: 720,
  lineHeight: 1.6,
  paragraphSpacing: 8,
  listMarkerGap: 4,
  topPadding: 96,
  heading1Scale: 2,
  heading2Scale: 1.5,
  heading3Scale: 1.2,
  heading1MarginTop: 0,
  heading1MarginBottom: 0,
  heading2MarginTop: 0,
  heading2MarginBottom: 0,
  heading3MarginTop: 0,
  heading3MarginBottom: 0,
  codeWrap: false,
};

const store = new Store<Preferences>({ name: 'preferences', defaults: DEFAULTS });

// 偏好設定面板、中英互譯與右鍵選單自訂已移除；清掉舊版存下的 API Key 等欄位。
for (const key of ['openRouterApiKey', 'openRouterModel', 'aiGlobalInstruction', 'menuCommands']) {
  if (store.has(key as keyof Preferences)) store.delete(key as keyof Preferences);
}

export function getPreferences(): Preferences {
  const result = {} as Record<keyof Preferences, unknown>;
  for (const key of Object.keys(DEFAULTS) as (keyof Preferences)[]) {
    result[key] = store.get(key, DEFAULTS[key]);
  }
  return result as Preferences;
}

export function setPreference(key: string, value: unknown): void {
  store.set(key as keyof Preferences, value as never);
}
