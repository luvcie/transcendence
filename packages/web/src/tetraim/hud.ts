import { MAX_HP, WEAPONS } from "@42tris/tetraim";

const $ = <T extends HTMLElement>(root: ParentNode, selector: string) => root.querySelector<T>(selector)!;

/** The DOM overlay drawn over the canvas: plain elements, updated only when values change. */
export class ArenaHud {
  private readonly hp: HTMLElement;
  private readonly hpFill: HTMLElement;
  private readonly weapons: HTMLElement[];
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

    const slots = $(root, "[data-weapons]");
    this.weapons = WEAPONS.map((w, i) => {
      const slot = document.createElement("li");
      slot.className = "weapon-slot";
      const icon = document.createElement("span");
      icon.className = "weapon-icon";
      icon.setAttribute("aria-hidden", "true");
      for (const [x, y] of w.cells) {
        const mino = document.createElement("i");
        mino.style.gridColumn = String(x + 1);
        mino.style.gridRow = String(2 - y);
        mino.style.background = w.color;
        icon.append(mino);
      }
      const label = document.createElement("span");
      label.textContent = `${i + 1} ${w.name}`;
      const cooldown = document.createElement("span");
      cooldown.className = "weapon-cooldown";
      slot.append(icon, label, cooldown);
      slots.append(slot);
      return slot;
    });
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
      this.hpFill.dataset.low = hp <= 30 ? "true" : "false";
    }
  }

  setWeapon(selected: number, cooldownFraction: number) {
    const key = `${selected}:${cooldownFraction.toFixed(2)}`;
    if (this.last.get("weapon") === key) return;
    this.last.set("weapon", key);
    this.weapons.forEach((slot, i) => {
      slot.toggleAttribute("data-selected", i === selected);
      (slot.lastElementChild as HTMLElement).style.transform = `scaleX(${i === selected ? cooldownFraction : 0})`;
    });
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
    this.vignette.style.opacity = String(Math.min(0.85, 0.25 + amount / 80));
    this.vignette.style.transition = "none";
    void this.vignette.offsetWidth;
    this.vignette.style.transition = "";
    this.vignette.style.opacity = "0";
  }
}
