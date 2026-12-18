import type { LolApmApi } from './index';

declare global {
  interface Window {
    lolapm: LolApmApi;
  }
}
export {};
