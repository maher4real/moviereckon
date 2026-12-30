export interface ProviderSettings {
  revision: number;
  plavio: boolean;
  repos: {
    name: string;
    manifest: string;
    enabled: boolean;
    refreshed?: string;
    stale?: boolean;
    scrapers: { id: string; enabled: boolean; supportedTypes: string[] }[];
  }[];
}
