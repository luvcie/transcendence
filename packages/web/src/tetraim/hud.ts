import { MAX_HP, WEAPONS } from "@42tris/tetraim";

const $ = <T extends HTMLElement>(root: ParentNode, selector: string) => root.querySelector<T>(selector)!;

/** The DOM overlay drawn over the canvas: plain elements, updated only when values change. */
export class ArenaHud {
  private readonly hp: HTMLElement;
  private readonly hpFill: HTMLElement;
  private readonly gunIcon: HTMLElement;
  private readonly gunName: HTMLElement;
  private readonly ammo: HTMLElement;
  private readonly reloadBar: HTMLElement;
  private readonly banner: HTMLElement;
  private bannerTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly scoreMe: HTMLElement;
  private readonly scoreThem: HTMLElement;
  private readonly nameMe: HTMLElement;
  private readonly nameThem: HTMLElement;
  private readonly feed: HTMLElement;
  private readonly hitmarker: HTMLElement;
  private readonly vignette: HTMLElement;
  private readonly center: HTMLElement;
  private readonly stats: HTMLElement;
  private readonly code: HTMLElement;
  private hitTimer: ReturnType<typeof setTimeout> | undefined;
  private last = new Map<string, string>();

  constructor(root: HTMLElement) {
    this.hp = $(root, "[data-hp-value]");
    this.hpFill = $(root, "[data-hp-fill]");
    this.scoreMe = $(root, "[data-score-me]");
    this.scoreThem = $(root, "[data-score-them]");
    this.nameMe = $(root, "[data-name-me]");
    this.nameThem = $(root, "[data-name-them]");
    this.feed = $(root, "[data-feed]");
    this.hitmarker = $(root, "[data-hitmarker]");
    this.vignette = $(root, "[data-vignette]");
    this.center = $(root, "[data-center]");
    this.stats = $(root, "[data-stats]");
    this.code = $(root, "[data-room-code]");

    this.gunIcon = $(root, "[data-gun-icon]");
    this.gunName = $(root, "[data-gun-name]");
    this.ammo = $(root, "[data-ammo]");
    this.reloadBar = $(root, "[data-reload]");
    this.banner = $(root, "[data-banner]");
  }

  /** Writes text only when it changed, so per-frame calls cost nothing. */
  private text(key: string, el: HTMLElement, value: string) {
    if (this.last.get(key) === value) return;
    this.last.set(key, value);
    el.textContent = value;
  }

  setHp(hp: number) {
    this.text("hp", this.hp, String(Math.max(0, hp)));
    const pct = `${Math.max(0, Math.min(100, (hp / MAX_HP) * 100))}%`;
    if (this.last.get("hpw") !== pct) {
      this.last.set("hpw", pct);
      this.hpFill.style.width = pct;
      this.hpFill.dataset.low = hp <= MAX_HP * 0.3 ? "true" : "false";
    }
  }

  /** The gun in hand, its magazine, and reload progress from 0 to 1 (or -1 when not reloading). */
  setWeapon(weapon: number, ammo: number, reload: number) {
    const def = WEAPONS[weapon]!;
    if (this.last.get("gun") !== def.name) {
      this.last.set("gun", def.name);
      this.gunName.textContent = def.name;
      this.gunIcon.replaceChildren(...def.cells.map(([x, y]) => {
        const mino = document.createElement("i");
        mino.style.gridColumn = String(x + 1);
        mino.style.gridRow = String(2 - y);
        mino.style.background = def.color;
        return mino;
      }));
    }
    this.text("ammo", this.ammo, reload >= 0 ? "Reloading" : `${ammo} / ${def.magazine}`);
    const bar = reload >= 0 ? reload.toFixed(2) : "-";
    if (this.last.get("reload") !== bar) {
      this.last.set("reload", bar);
      this.reloadBar.hidden = reload < 0;
      this.reloadBar.style.transform = `scaleX(${Math.max(0, reload)})`;
    }
    this.ammo.dataset.empty = ammo === 0 || reload >= 0 ? "true" : "false";
  }

  /** A short announcement under the crosshair, such as a new gun. */
  announce(text: string, color: string) {
    this.banner.textContent = text;
    this.banner.style.color = color;
    this.banner.hidden = false;
    this.banner.style.animation = "none";
    void this.banner.offsetWidth;
    this.banner.style.animation = "";
    clearTimeout(this.bannerTimer);
    this.bannerTimer = setTimeout(() => { this.banner.hidden = true; }, 2200);
  }

  setScores(meName: string, me: number, themName: string, them: number) {
    this.text("nm", this.nameMe, meName);
    this.text("nt", this.nameThem, themName);
    this.text("sm", this.scoreMe, String(me));
    this.text("st", this.scoreThem, String(them));
  }

  setRoomCode(code: string) {
    this.text("code", this.code, code);
  }

  setCenter(message: string) {
    this.text("center", this.center, message);
    this.center.hidden = message === "";
  }

  setStats(text: string) {
    this.text("stats", this.stats, text);
  }

  feedLine(text: string, mine: boolean) {
    const line = document.createElement("li");
    line.textContent = text;
    if (mine) line.dataset.mine = "true";
    this.feed.prepend(line);
    while (this.feed.children.length > 4) this.feed.lastElementChild!.remove();
    setTimeout(() => line.remove(), 5000);
  }

  hit(head: boolean, killed: boolean) {
    this.hitmarker.dataset.kind = killed ? "kill" : head ? "head" : "body";
    this.hitmarker.hidden = false;
    this.hitmarker.style.animation = "none";
    void this.hitmarker.offsetWidth; // restart the animation
    this.hitmarker.style.animation = "";
    clearTimeout(this.hitTimer);
    this.hitTimer = setTimeout(() => { this.hitmarker.hidden = true; }, killed ? 350 : 180);
  }

  hurt(amount: number) {
    this.vignette.style.opacity = String(Math.min(0.85, 0.25 + (amount / MAX_HP) * 0.8));
    this.vignette.style.transition = "none";
    void this.vignette.offsetWidth;
    this.vignette.style.transition = "";
    this.vignette.style.opacity = "0";
  }
}
