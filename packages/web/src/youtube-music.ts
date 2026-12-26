// @unocss-include
interface Player {
  destroy(): void;
  getIframe(): HTMLIFrameElement;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  loadVideoById(options: { videoId: string; startSeconds: number }): void;
  pauseVideo(): void;
  playVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  setVolume(volume: number): void;
}

interface PlayerOptions {
  width: number;
  height: number;
  videoId: string;
  playerVars: { enablejsapi: number; origin: string; playsinline: number; start?: number };
  events: {
    onReady(): void;
    onStateChange(event: { data: number }): void;
    onError(event: { data: number }): void;
    onAutoplayBlocked(): void;
  };
}

interface YouTubeAPI {
  Player: new (slot: HTMLElement, options: PlayerOptions) => Player;
}

let apiLoading: Promise<YouTubeAPI> | undefined;
function loadAPI() {
  const page = window as Window & { YT?: YouTubeAPI; onYouTubeIframeAPIReady?: () => void };
  if (page.YT?.Player) return Promise.resolve(page.YT);
  return apiLoading ??= new Promise<YouTubeAPI>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    const previous = page.onYouTubeIframeAPIReady;
    const fail = () => {
      page.onYouTubeIframeAPIReady = previous;
      script.remove();
      apiLoading = undefined;
      reject(new Error("YouTube player API unavailable"));
    };
    page.onYouTubeIframeAPIReady = () => {
      page.onYouTubeIframeAPIReady = previous;
      if (page.YT?.Player) resolve(page.YT);
      else fail();
      previous?.();
    };
    script.onerror = fail;
    document.head.append(script);
  });
}

export async function fetchYoutubeTitle(videoId: string, request = fetch): Promise<string> {
  try {
    const query = new URLSearchParams({ url: `https://www.youtube.com/watch?v=${videoId}`, format: "json" });
    const response = await request(`https://www.youtube.com/oembed?${query}`, { signal: AbortSignal.timeout(5000) });
    if (response.ok) {
      const data = await response.json() as { title?: unknown } | null;
      if (typeof data?.title === "string" && data.title.trim()) return data.title.trim().slice(0, 200);
    }
  } catch {}
  return videoId;
}

const MAX_RETRIES = 3;

export class YouTubeMusic {
  private note = "";
  private request?: AbortController;
  private loading?: Promise<void>;
  private player?: Player;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private progressTimer?: ReturnType<typeof setInterval>;
  private ready = false;
  private playing = false;
  private requestedPlay = false;
  private autoplayBlocked = false;
  private position = 0;
  private volume = 0;

  constructor(private host: HTMLElement, private changed: () => void) {
    this.host.hidden = true;
    this.host.inert = true;
    this.host.setAttribute("aria-hidden", "true");
    this.host.className = "u-fixed u-bottom-0 u-left-0 u-w-[1px] u-h-[1px] u-overflow-hidden u-opacity-0 u-pointer-events-none";
  }

  get message() { return this.note; }

  prepare(videoId: string): Promise<void> {
    if (this.loading) return this.loading;
    this.report("");
    let retryPosition = this.position;
    let retries = 0;
    let duration = 0;
    const request = this.request = new AbortController();
    const active = () => !request.signal.aborted;
    this.loading = (async () => {
      const { Player } = await loadAPI();
      if (!active()) return;
      const retryAutoplay = () => {
        if (!active() || !this.autoplayBlocked || !this.playing || !this.ready || document.hidden) return;
        this.autoplayBlocked = false;
        this.sync();
      };
      document.addEventListener("pointerdown", retryAutoplay, { capture: true, signal: request.signal });
      document.addEventListener("keydown", retryAutoplay, { capture: true, signal: request.signal });

      const mount = () => {
        if (!active()) return;
        this.retryTimer = undefined;
        this.player?.destroy();
        this.ready = this.requestedPlay = this.autoplayBlocked = false;
        const slot = document.createElement("div");
        this.host.replaceChildren(slot);
        this.host.hidden = false;
        const playerVars: PlayerOptions["playerVars"] = {
          enablejsapi: 1,
          origin: location.origin,
          playsinline: 1,
          ...(this.position > 0 ? { start: Math.round(this.position) } : {}),
        };
        // The iframe can report zero while switching states or after an error.
        const remember = () => {
          const time = player.getCurrentTime();
          if (Number.isFinite(time) && time > this.position) this.position = time;
          duration = Math.max(duration, player.getDuration() || 0);
          return time;
        };
        let checkingError = false;
        const recover = () => {
          checkingError = false;
          clearInterval(this.progressTimer);
          clearTimeout(this.retryTimer);
          if (this.position >= retryPosition + 5) retries = 0;
          if (retries >= MAX_RETRIES) {
            this.fail("Music unavailable. YouTube could not play this video.");
            return;
          }
          retryPosition = this.position;
          if (++retries === 1 && this.ready && this.playing && !document.hidden) {
            // A failed in-place reload can sit in UNSTARTED for 20 seconds.
            this.retryTimer = setTimeout(recover, 5000);
            player.loadVideoById({ videoId, startSeconds: this.position });
          } else mount();
        };
        let correcting = false;
        const trackPlayback = () => {
          // A reload can briefly report zero while buffering. Only correct actual playback.
          if (remember() < this.position - 2) {
            if (correcting) return recover();
            correcting = true;
            player.seekTo(this.position, true);
          } else correcting = false;
        };
        const handlePlaybackError = () => {
          if (!this.ready) return recover();
          const time = remember();
          if (!this.playing || document.hidden || player.getPlayerState() !== 1) return recover();
          // Error 5 can arrive before the player leaves PLAYING.
          checkingError = true;
          clearTimeout(this.retryTimer);
          this.retryTimer = setTimeout(() => {
            checkingError = false;
            if (player.getPlayerState() !== 1 || !(remember() > time)) recover();
          }, 250);
        };
        const player = this.player = new Player(slot, {
          width: 200,
          height: 200,
          videoId,
          playerVars,
          events: {
            onReady: () => {
              if (!active() || this.player !== player) return;
              this.ready = true;
              player.setVolume(this.volume);
              this.sync();
            },
            onStateChange: ({ data }) => {
              if (!active() || this.player !== player) return;
              clearInterval(this.progressTimer);
              if (checkingError && data === -1) return recover();
              checkingError = false;
              if (data === 0) {
                remember();
                if (!duration || this.position < duration - 2) return recover();
                clearTimeout(this.retryTimer);
                this.position = retryPosition = retries = 0;
                correcting = false;
                if (this.playing && !document.hidden) {
                  player.seekTo(0, true);
                  player.playVideo();
                }
                return;
              }
              if (data !== 1) return;
              if (!this.playing || document.hidden) player.pauseVideo();
              else {
                clearTimeout(this.retryTimer);
                this.retryTimer = undefined;
                this.autoplayBlocked = false;
                this.report("");
                this.progressTimer = setInterval(trackPlayback, 500);
                trackPlayback();
              }
            },
            onError: ({ data }) => {
              if (!active() || this.player !== player) return;
              if (data === 5) return handlePlaybackError();
              this.fail(data === 101 || data === 150
                ? "Music unavailable. This video cannot play in an embedded player."
                : "Music unavailable. YouTube could not play this video.");
            },
            onAutoplayBlocked: () => {
              if (!active() || this.player !== player || !this.playing) return;
              clearTimeout(this.retryTimer);
              this.autoplayBlocked = true;
              this.requestedPlay = false;
              this.report("Press a key or click to start music.");
            },
          },
        });
        const iframe = player.getIframe();
        iframe.title = "Background music player";
        iframe.tabIndex = -1;
      };
      mount();
    })().catch(() => {
      if (active()) this.fail("Music unavailable. The YouTube player could not load.");
    });
    return this.loading;
  }

  setVolume(volume: number) {
    this.volume = Math.min(100, Math.max(0, Math.round(volume))) || 0;
    if (this.ready) this.player?.setVolume(this.volume);
  }

  setPlaying(playing: boolean) {
    this.playing = playing;
    if (!playing) this.autoplayBlocked = false;
    this.sync();
  }

  release() {
    this.playing = false;
    this.position = 0;
    this.clearPlayer();
    this.loading = undefined;
    this.report("");
  }

  private sync() {
    const play = this.playing && !document.hidden;
    if (!this.ready || play === this.requestedPlay) return;
    this.requestedPlay = play;
    if (play) this.player?.playVideo();
    else {
      clearInterval(this.progressTimer);
      clearTimeout(this.retryTimer);
      this.player?.pauseVideo();
    }
  }

  private report(message: string) {
    const changed = this.note !== message;
    this.note = message;
    if (changed) this.changed();
  }

  private clearPlayer() {
    clearInterval(this.progressTimer);
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.request?.abort();
    this.player?.destroy();
    this.player = undefined;
    this.ready = this.requestedPlay = this.autoplayBlocked = false;
    this.host.replaceChildren();
    this.host.hidden = true;
  }

  private fail(message: string) {
    this.clearPlayer();
    this.loading = undefined;
    this.report(message);
  }
}
