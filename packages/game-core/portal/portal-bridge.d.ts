export interface GoogleAdBreakPlacementInfo {
  breakType?: string;
  breakName?: string;
  breakFormat?: string;
  breakStatus?: 'viewed' | 'dismissed' | 'notReady' | 'timeout' | 'invalid' | 'error' | 'noAdPreloaded' | 'frequencyCapped' | 'other';
}

export interface GoogleAdBreakConfig {
  type: 'preroll' | 'start' | 'pause' | 'next' | 'browse' | 'reward';
  name?: string;
  beforeAd?: () => void;
  afterAd?: () => void;
  beforeReward?: (showAdFn: () => void) => void;
  adDismissed?: () => void;
  adViewed?: () => void;
  adBreakDone?: (placementInfo: GoogleAdBreakPlacementInfo) => void;
}

export interface CustomPortalAdProvider {
  showRewarded?: (placement: string) => Promise<boolean | { rewarded: boolean; reason?: 'completed' | 'cancelled' | 'unavailable' }> | boolean;
  showInterstitial?: (placement: string) => Promise<boolean> | boolean;
}

export interface RosPortalBridgeOptions {
  window?: Window & typeof globalThis;
  document?: Document;
  iframe?: HTMLIFrameElement;
  iframeSelector?: string;
  fullscreenContainer?: HTMLElement;
  patchPermissions?: boolean;
  targetOrigin?: string;
  allowedGameOrigins?: readonly string[];
  rewardWhenNoSdk?: boolean;
  rewardOnNoFill?: boolean;
  forwardGtag?: boolean;
  adBreakTimeoutMs?: number;
  strictAdsenseCheck?: boolean;
  adProvider?: CustomPortalAdProvider;
  onScore?: (score: number) => void;
  onLoadingProgress?: (progress: number) => void;
  onReady?: () => void;
  onGameplayChange?: (active: boolean) => void;
  onTrack?: (event: string, data: Readonly<Record<string, unknown>>) => void;
  onAdStart?: (info: { kind: 'rewarded' | 'interstitial'; placement: string; requestId: string }) => void;
  onAdEnd?: (info: { kind: 'rewarded' | 'interstitial'; placement: string; requestId: string; result: unknown }) => void;
  onAdBlocked?: (info: { kind: 'rewarded' | 'interstitial'; placement: string; requestId: string }) => void;
}

export interface RosPortalControl {
  readonly iframe: HTMLIFrameElement;
  readonly isPseudoFullscreen: boolean;
  setMuted(muted: boolean): boolean;
  pause(): boolean;
  resume(): boolean;
  focus(): void;
  enterFullscreen(): Promise<boolean>;
  exitFullscreen(): Promise<boolean>;
  toggleFullscreen(): Promise<boolean>;
  unloadGame(): void;
  destroy(): void;
}

export function initRosPortalBridge(options?: RosPortalBridgeOptions): RosPortalControl | null;
export function patchIframePermissions(iframe: HTMLIFrameElement): void;
export function autoBoot(root: unknown): void;
