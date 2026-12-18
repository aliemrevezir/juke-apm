import type { LolApmApi } from '@shared/bridge';

declare global {
  interface Window {
    lolapm: LolApmApi;
  }
}
export {};
