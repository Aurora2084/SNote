/// <reference types="vite/client" />
import type { SnoteAPI } from '../shared/types';

declare global {
  interface Window {
    snoteAPI: SnoteAPI;
  }
}

export {};
