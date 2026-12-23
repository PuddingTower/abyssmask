import type { KeepAliveStatus } from '../types';

interface NavigatorAudioSession {
  type: 'auto' | 'playback' | 'transient' | 'transient-solo' | 'ambient' | 'play-and-record';
}

interface BatteryManagerLike extends EventTarget {
  charging: boolean;
  level: number;
}

interface NavigatorExtended extends Navigator {
  audioSession?: NavigatorAudioSession;
  getBattery?: () => Promise<BatteryManagerLike>;
}

// Standards-compliant 16x16 2fps 1s black H.264 Baseline Profile Level 3.0 +faststart silent MP4 (1512 bytes)
// Used only as fallback when Screen Wake Lock API is unavailable or rejected (e.g. iPadOS < 18.4 Home Screen PWA).
const SILENT_TINY_MP4_DATA_URI =
  'data:video/mp4;base64,' +
  'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAMrbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAA+gAAQAAAQAA' +
  'AAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAA' +
  'AlV0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAA+gAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAA' +
  'AAAAAAAAAAAAAABAAAAAABAAAAAQAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAPoAAAAAAABAAAAAAHNbWRpYQAAACBtZGhk' +
  'AAAAAAAAAAAAAAAAAABAAAAAQABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABeG1p' +
  'bmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAThzdGJsAAAAuHN0c2QA' +
  'AAAAAAAAAQAAAKhhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAABAAEABIAAAASAAAAAAAAAABFUxhdmM2My4yNC4xMDAgbGli' +
  'eDI2NAAAAAAAAAAAAAAAGP//AAAALmF2Y0MBQsAe/+EAFmdCwB7ZHsBEAAADAAQAAAMAEDxYuSABAAVoy4PLIAAAABBwYXNwAAAA' +
  'AQAAAAEAAAAUYnRydAAAAAAAABRoAAAAAAAAABhzdHRzAAAAAAAAAAEAAAACAAAgAAAAABRzdHNzAAAAAAAAAAEAAAABAAAAHHN0' +
  'c2MAAAAAAAAAAQAAAAEAAAACAAAAAQAAABxzdHN6AAAAAAAAAAAAAAACAAACgwAAAAoAAAAUc3RjbwAAAAAAAAABAAADWwAAAGJ1' +
  'ZHRhAAAAWm1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAG1kaXJhcHBsAAAAAAAAAAAAAAAALWlsc3QAAAAlqXRvbwAAAB1kYXRhAAAA' +
  'AQAAAABMYXZmNjMuMTYuMTAwAAAACGZyZWUAAAKVbWRhdAAAAnAGBf//bNxF6b3m2Ui3lizYINkj7u94MjY0IC0gY29yZSAxNjUg' +
  'cjMyMjMgMDQ4MGNiMCAtIEguMjY0L01QRUctNCBBVkMgY29kZWMgLSBDb3B5bGVmdCAyMDAzLTIwMjUgLSBodHRwOi8vd3d3LnZp' +
  'ZGVvbGFuLm9yZy94MjY0Lmh0bWwgLSBvcHRpb25zOiBjYWJhYz0wIHJlZj0zIGRlYmxvY2s9MTowOjAgYW5hbHlzZT0weDE6MHgx' +
  'MTEgbWU9aGV4IHN1Ym1lPTcgcHN5PTEgcHN5X3JkPTEuMDA6MC4wMCBtaXhlZF9yZWY9MSBtZV9yYW5nZT0xNiBjaHJvbWFfbWU9' +
  'MSB0cmVsbGlzPTEgOHg4ZGN0PTAgY3FtPTAgZGVhZHpvbmU9MjEsMTEgZmFzdF9wc2tpcD0xIGNocm9tYV9xcF9vZmZzZXQ9LTIg' +
  'dGhyZWFkcz0xIGxvb2thaGVhZF90aHJlYWRzPTEgc2xpY2VkX3RocmVhZHM9MCBucj0wIGRlY2ltYXRlPTEgaW50ZXJsYWNlZD0w' +
  'IGJsdXJheV9jb21wYXQ9MCBjb25zdHJhaW5lZF9pbnRyYT0wIGJmcmFtZXM9MCB3ZWlnaHRwPTAga2V5aW50PTI1MCBrZXlpbnRf' +
  'bWluPTIgc2NlbmVjdXQ9NDAgaW50cmFfcmVmcmVzaD0wIHJjX2xvb2thaGVhZD00MCByYz1jcmYgbWJ0cmVlPTEgY3JmPTIzLjAg' +
  'cWNvbXA9MC42MCBxcG1pbj0wIHFwbWF4PTY5IHFwc3RlcD00IGlwX3JhdGlvPTEuNDAgYXE9MToxLjAwAIAAAAALZYiEBTyYoAA/' +
  'v4AAAAAGQZo4CXqA';

export class IPadKeepAlive {
  private status: KeepAliveStatus = {
    audioSession: 'unknown',
    wakeLock: 'released',
    mediaSession: false,
    charging: null,
    batteryLevel: null
  };

  private active = false;
  private wakeSentinel: WakeLockSentinel | null = null;
  private fallbackVideo: HTMLVideoElement | null = null;
  private onVisibilityCb?: () => void;
  private visibilityListener: (() => void) | null = null;
  private batteryRef: BatteryManagerLike | null = null;
  private batteryListener: (() => void) | null = null;
  private lastTitle = 'AbyssMask · 静界护眠';
  private lastArtist = '四阶段动态抗脚步声 3A 声景';

  /**
   * Must be invoked inside a synchronous user-gesture call stack (pointerdown / click).
   */
  public async activate(onVisibility?: () => void): Promise<KeepAliveStatus> {
    this.active = true;
    this.onVisibilityCb = onVisibility;

    // 1. Synchronous AudioSession configuration (bypasses iPad silent/mute switch & prevents media interruption)
    this.applyAudioSessionSync();

    // 2. Synchronous MediaSession metadata registration
    this.configureMediaSessionSync(this.lastTitle, this.lastArtist);

    // 3. Attach visibilitychange self-healing listener
    this.attachVisibilityHandler();

    // 4. Screen Wake Lock with automatic hidden 1x1 <video> fallback
    await this.acquireWakeProtection();

    // 5. Optional Battery Status inspection
    await this.probeBattery();

    return this.getStatus();
  }

  public updateMetadata(title: string, artist: string): void {
    this.lastTitle = title;
    this.lastArtist = artist;
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      if (typeof MediaMetadata !== 'undefined') {
        navigator.mediaSession.metadata = new MediaMetadata({
          title,
          artist,
          album: 'AbyssMask · iPad Pro M5 声学护盾'
        });
      }
      navigator.mediaSession.playbackState = this.active ? 'playing' : 'none';
      this.status.mediaSession = true;
    } catch {
      // Ignore restricted WebView MediaSession errors
    }
  }

  public async release(): Promise<void> {
    this.active = false;

    if (this.visibilityListener && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityListener);
      this.visibilityListener = null;
    }

    if (this.batteryRef && this.batteryListener) {
      this.batteryRef.removeEventListener('chargingchange', this.batteryListener);
      this.batteryRef.removeEventListener('levelchange', this.batteryListener);
      this.batteryListener = null;
      this.batteryRef = null;
    }

    if (this.wakeSentinel) {
      try {
        await this.wakeSentinel.release();
      } catch {
        // Ignore already-released sentinel
      }
      this.wakeSentinel = null;
    }

    this.destroyFallbackVideo();

    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = 'paused';
      } catch {
        // Ignore
      }
    }

    this.status.wakeLock = 'released';
  }

  public getStatus(): KeepAliveStatus {
    return { ...this.status };
  }

  private applyAudioSessionSync(): void {
    if (typeof navigator === 'undefined') {
      this.status.audioSession = 'unsupported';
      return;
    }
    const nav = navigator as NavigatorExtended;
    if (nav.audioSession) {
      try {
        nav.audioSession.type = 'playback';
        this.status.audioSession = 'playback';
        return;
      } catch {
        this.status.audioSession = 'unsupported';
        return;
      }
    }
    this.status.audioSession = 'unsupported';
  }

  private configureMediaSessionSync(title: string, artist: string): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      this.status.mediaSession = false;
      return;
    }
    try {
      this.updateMetadata(title, artist);
      this.status.mediaSession = true;
    } catch {
      this.status.mediaSession = false;
    }
  }

  private async acquireWakeProtection(): Promise<void> {
    if (!this.active) return;

    if (typeof navigator !== 'undefined' && 'wakeLock' in navigator && navigator.wakeLock) {
      try {
        if (this.wakeSentinel && !this.wakeSentinel.released) {
          this.status.wakeLock = 'active';
          return;
        }
        const sentinel = await navigator.wakeLock.request('screen');
        this.wakeSentinel = sentinel;
        this.destroyFallbackVideo();
        this.status.wakeLock = 'active';

        sentinel.addEventListener('release', () => {
          if (this.wakeSentinel === sentinel) {
            this.wakeSentinel = null;
            if (!this.active) {
              this.status.wakeLock = 'released';
            }
          }
        });
        return;
      } catch {
        // WakeLock rejected (e.g. Low Power Mode or iPadOS < 18.4 standalone PWA): engage video fallback
      }
    }

    const ok = await this.startFallbackVideo();
    this.status.wakeLock = ok ? 'fallback-video' : 'unsupported';
  }

  private async startFallbackVideo(): Promise<boolean> {
    if (typeof document === 'undefined') return false;
    try {
      if (!this.fallbackVideo) {
        const video = document.createElement('video');
        video.muted = true;
        video.defaultMuted = true;
        video.loop = true;
        video.playsInline = true;
        video.setAttribute('playsinline', '');
        video.setAttribute('webkit-playsinline', '');
        video.setAttribute('aria-hidden', 'true');
        video.tabIndex = -1;
        video.src = SILENT_TINY_MP4_DATA_URI;
        Object.assign(video.style, {
          position: 'fixed',
          width: '1px',
          height: '1px',
          left: '-4px',
          bottom: '-4px',
          opacity: '0.001',
          pointerEvents: 'none',
          zIndex: '-1'
        });
        document.body.appendChild(video);
        this.fallbackVideo = video;
      }
      await this.fallbackVideo.play();
      return true;
    } catch {
      this.destroyFallbackVideo();
      return false;
    }
  }

  private destroyFallbackVideo(): void {
    if (!this.fallbackVideo) return;
    try {
      this.fallbackVideo.pause();
      this.fallbackVideo.removeAttribute('src');
      this.fallbackVideo.load();
      this.fallbackVideo.remove();
    } catch {
      // Ignore DOM cleanup errors
    }
    this.fallbackVideo = null;
  }

  private attachVisibilityHandler(): void {
    if (typeof document === 'undefined') return;
    if (this.visibilityListener) {
      document.removeEventListener('visibilitychange', this.visibilityListener);
    }
    this.visibilityListener = () => {
      if (!this.active) return;
      if (document.visibilityState === 'visible') {
        this.applyAudioSessionSync();
        void this.acquireWakeProtection();
        this.onVisibilityCb?.();
      }
    };
    document.addEventListener('visibilitychange', this.visibilityListener);
  }

  private async probeBattery(): Promise<void> {
    if (typeof navigator === 'undefined') return;
    const nav = navigator as NavigatorExtended;
    if (typeof nav.getBattery !== 'function') return;
    try {
      const batt = await nav.getBattery();
      this.batteryRef = batt;
      const sync = () => {
        this.status.charging = Boolean(batt.charging);
        this.status.batteryLevel = Number.isFinite(batt.level) ? batt.level : null;
      };
      sync();
      if (this.batteryListener) {
        batt.removeEventListener('chargingchange', this.batteryListener);
        batt.removeEventListener('levelchange', this.batteryListener);
      }
      this.batteryListener = sync;
      batt.addEventListener('chargingchange', sync);
      batt.addEventListener('levelchange', sync);
    } catch {
      // Safari / privacy-hardened browsers omit Battery API
    }
  }
}
