/// <reference types="vite/client" />
import type React from 'react';
import type { SnoteAPI } from '../shared/types';

export interface ElectronWebviewElement extends HTMLElement {
  src: string;
  partition?: string;
  allowpopups?: string;
  reload(): void;
  goBack(): void;
  goForward(): void;
  canGoBack(): boolean;
  canGoForward(): boolean;
  capturePage(): Promise<{ toDataURL(): string }>;
}

declare global {
  interface Window {
    snoteAPI: SnoteAPI;
  }

  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      webview: React.DetailedHTMLProps<
        React.HTMLAttributes<ElectronWebviewElement>,
        ElectronWebviewElement
      > & {
        src?: string;
        partition?: string;
        allowpopups?: boolean;
      };
    }
  }
}

export {};
