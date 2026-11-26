import type { OvenChromeBridge, OvenInternalBridge } from '../main/types';

declare global {
  interface Window {
    oven: OvenChromeBridge;
    ovenInternal?: OvenInternalBridge;
  }
}

export {};
