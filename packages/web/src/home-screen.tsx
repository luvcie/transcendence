import { Card } from "@kobalte/core/card";
import { Tooltip } from "@kobalte/core/tooltip";
import { render, type JSX } from "@solidjs/web";
import { createSignal, createUniqueId, onSettled, Show } from "solid-js";
import { Piece, type PieceId } from "@42tris/core";
import { toolPaths } from "./app-view";
import { cellPixels, onResolutionChange, pixelRatio } from "./canvas-resolution";
import type { HomeActions, HomeScreenProps, MountedHomeScreen } from "./home-contract";
import type { SingleplayerMode } from "./singleplayer";
import { drawPiecePreview } from "./tile-renderer";
import { Button } from "./ui/button";
import { CheckboxField } from "./ui/checkbox-field";

/** A mode's piece icon; `rotation` turns it clockwise that many times from its spawn orientation. */
function ModeIcon(props: { piece: PieceId; rotation?: number }) {
  return <canvas class="mode-icon" data-piece={props.piece} data-rotation={props.rotation ?? 0} aria-hidden="true" />;
}

function DirectMode(props: {
  mode: SingleplayerMode;
  name: string;
  description: string;
  piece: PieceId;
  chooseMode: HomeActions["chooseMode"];
}) {
  return <Button id={`${props.mode}-card-front`} appearance="card" class="mode-card-front"
    data-mode={props.mode} onClick={() => { void props.chooseMode(props.mode); }}>
    <ModeIcon piece={props.piece} />
    <span class="u-grid u-gap-[4px]">
      <span class="u-card-title">{props.name}</span>
      <span class="home-card-description u-leading-[1.5]">{props.description}</span>
    </span>
    <span class="u-text-ui-accent" aria-hidden="true">→</span>
  </Button>;
}

function PlannedMode(props: { name: string; description: string; piece: PieceId }) {
  const id = createUniqueId();

  return <Button appearance="card" class="mode-card-front mode-card-planned" disabled
    aria-labelledby={`${id}-title`} aria-describedby={`${id}-description planned-mode-status`}>
    <ModeIcon piece={props.piece} />
    <span class="u-grid u-gap-[4px]">
      <span id={`${id}-title`} class="u-card-title">{props.name}</span>
      <span id={`${id}-description`} class="home-card-description u-leading-[1.5]">{props.description}</span>
    </span>
  </Button>;
}

interface ModeCardProps {
  mode: SingleplayerMode;
  name: string;
  description: string;
  piece: PieceId;
  chooseMode: HomeActions["chooseMode"];
  children: JSX.Element;
}

function ModeCard(props: ModeCardProps) {
  const [open, setOpen] = createSignal(false);
  const backId = () => `${props.mode}-card-back`;
  const expanded = () => open() ? "true" : "false";
  let front!: HTMLButtonElement;
  let back!: HTMLDivElement;

  function changeFace(isOpen: boolean) {
    setOpen(isOpen);
    onSettled(() => {
      if (!front.isConnected || open() !== isOpen || front.ownerDocument.querySelector("dialog[open]")) return;
      const firstOption = back.querySelector<HTMLElement>("input:not(:disabled)") ?? back.querySelector("button");
      (isOpen ? firstOption : front)?.focus({ preventScroll: true });
    });
  }

  return <Card as="article" id={`${props.mode}-card`} class="u-grid u-grid-cols-[minmax(0,1fr)]">
    <Button ref={element => { front = element; }} id={`${props.mode}-card-front`} appearance="card" class="u-card-face mode-card-front"
      inert={open()} aria-hidden={expanded()} aria-expanded={expanded()} aria-controls={backId()}
      onClick={() => changeFace(true)}>
      <ModeIcon piece={props.piece} />
      <span class="u-grid u-gap-[4px]">
        <Card.Title as="span" class="u-card-title">{props.name}</Card.Title>
        <Card.Description as="span" class="home-card-description u-leading-[1.5]">{props.description}</Card.Description>
      </span>
      <span class="u-text-ui-accent" aria-hidden="true">→</span>
    </Button>
    <Card.Content ref={element => { back = element; }} id={backId()} role="group" aria-label={`${props.name} options`}
      class="u-card-face mode-card-options u-relative u-grid u-content-center u-gap-[12px] u-py-[16px]
        u-bg-ui-surface u-border u-border-solid u-border-ui-border u-cursor-pointer"
      inert={!open()} aria-hidden={open() ? "false" : "true"}
      onClick={event => {
        if (event.target instanceof Element && !event.target.closest("button, input, label, [role=tooltip]")) changeFace(false);
      }}
      onKeyDown={event => {
        if (event.key !== "Escape" || event.repeat || event.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        changeFace(false);
      }}>
      {props.children}
      <Card.Footer class="u-card-actions">
        <Button appearance="primary" data-mode={props.mode} onClick={() => { void props.chooseMode(props.mode); }}>
          Play
        </Button>
      </Card.Footer>
      <Show when={open()}>
        <Tooltip placement="bottom-end">
          <Tooltip.Trigger as={Button} appearance="quiet" aria-label={`Back to ${props.name}`}
            onClick={() => changeFace(false)} class="mode-card-return u-absolute u-top-[10px] u-right-[18px]">
            <span aria-hidden="true">←</span>
          </Tooltip.Trigger>
          <Tooltip.Content class="u-bg-ui-control u-border u-border-solid u-border-ui-control-border
            u-text-ui-text u-cursor-default u-px-[8px] u-py-[4px]">
            Esc to go back
          </Tooltip.Content>
        </Tooltip>
      </Show>
    </Card.Content>
  </Card>;
}

function HomeScreen(props: HomeScreenProps & { headingRef: (heading: HTMLHeadingElement) => void }) {
  const [options, setOptions] = createSignal(() => props.preferences.getSnapshot());
  onSettled(() => props.preferences.subscribe(setOptions));
  let singleplayer!: HTMLElement;
  let arena!: HTMLElement;

  onSettled(() => {
    const canvases = [...singleplayer.querySelectorAll<HTMLCanvasElement>("canvas[data-piece]"), ...arena.querySelectorAll<HTMLCanvasElement>("canvas[data-piece]")];
    const icons = canvases.map(canvas => ({
      canvas, context: canvas.getContext("2d"), piece: Number(canvas.dataset.piece) as PieceId,
      rotation: Number(canvas.dataset.rotation ?? 0) % 4,
    }));
    const skins = props.skins;
    const redraw = () => {
      const cell = cellPixels(10, pixelRatio());
      const width = 5 * cell, height = 3 * cell;
      for (const { canvas, context, piece, rotation } of icons) {
        if (!context) continue;
        if (canvas.width !== width) canvas.width = width;
        if (canvas.height !== height) canvas.height = height;
        context.clearRect(0, 0, width, height);
        drawPiecePreview(context, piece, cell, width, height, 0, skins.loaded, 0, rotation);
      }
    };
    redraw();
    const unsubscribe = skins.subscribeLoaded(redraw);
    const stopWatchingResolution = onResolutionChange(redraw);
    return () => {
      unsubscribe();
      stopWatchingResolution();
    };
  });

  return <>
    <section ref={singleplayer} class="u-grid u-grid-rows-subgrid u-row-span-5" aria-labelledby="home-title">
      <h2 id="home-title" class="menu-label" tabindex="-1" ref={heading => props.headingRef(heading)}>Singleplayer</h2>
      <span id="planned-mode-status" hidden>Planned</span>
      <DirectMode mode="marathon" name="Marathon+" description="Fight for your life." piece={Piece.T} chooseMode={props.actions.chooseMode} />
      <ModeCard mode="sprint" name="Sprint 40L" description="Clear 40 lines as fast as possible." piece={Piece.I} chooseMode={props.actions.chooseMode}>
        <CheckboxField id="sprint-reset-finesse" preference="resetOnFinesseFault" checked={options().sprint.resetOnFinesseFault}
          onChange={checked => props.preferences.setOption({ mode: "sprint", option: "resetOnFinesseFault", checked })}>
          Reset on finesse fault
        </CheckboxField>
        <CheckboxField id="sprint-sound-finesse" preference="soundOnFinesseFault" checked={options().sprint.soundOnFinesseFault}
          onChange={checked => props.preferences.setOption({ mode: "sprint", option: "soundOnFinesseFault", checked })}>
          Sound on finesse fault
        </CheckboxField>
      </ModeCard>
      <PlannedMode name="Blitz" description="2 minutes fun." piece={Piece.Z} />
      <ModeCard mode="zen" name="Zen" description="Endless practice." piece={Piece.O} chooseMode={props.actions.chooseMode}>
        <CheckboxField id="zen-sound-finesse" preference="soundOnFinesseFault" checked={options().zen.soundOnFinesseFault}
          onChange={checked => props.preferences.setOption({ mode: "zen", option: "soundOnFinesseFault", checked })}>
          Sound on finesse fault
        </CheckboxField>
      </ModeCard>
    </section>
    <section ref={arena} class="u-grid u-grid-rows-subgrid u-row-span-2" aria-labelledby="home-arena-title">
      <h2 id="home-arena-title" class="menu-label">Arena</h2>
      {/* Tetraim is its own page (Babylon.js, Colyseus), so this is a plain link. */}
      <a id="tetraim-link" class="ui-button u-control-focus mode-card-front home-tool-link" data-appearance="card" href="/tetraim">
        {/* An L turned right twice. */}
        <ModeIcon piece={Piece.L} rotation={2} />
        <span class="u-grid u-gap-[4px]">
          <span class="u-card-title">Tetraim</span>
          <span class="home-card-description u-leading-[1.5]">1v1 tetris shooter.</span>
        </span>
        <span class="u-text-ui-accent" aria-hidden="true">→</span>
      </a>
    </section>
    <section class="u-grid u-grid-rows-subgrid u-row-span-2" aria-labelledby="home-tools-title">
      <h2 id="home-tools-title" class="menu-label">Tools</h2>
      <a id="editor-button" class="ui-button u-control-focus home-tool-link" data-appearance="card" href={toolPaths.emoji}
        onClick={event => {
          if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          event.preventDefault();
          void props.actions.openEditor();
        }}>
        <span class="u-grid u-gap-[4px]">
          <span class="u-card-title">Tetorisu Editor</span>
          <span class="home-card-description u-leading-[1.5]">Draw boards and play them, explore openers, export to gif (WIP).</span>
        </span>
        <span class="u-text-ui-accent" aria-hidden="true">→</span>
      </a>
    </section>
  </>;
}

export function mountHomeScreen(host: HTMLElement, props: HomeScreenProps): MountedHomeScreen {
  let heading: HTMLHeadingElement | undefined;
  const dispose = render(() => <HomeScreen preferences={props.preferences} actions={props.actions} skins={props.skins}
    headingRef={element => { heading = element; }} />, host);

  return {
    focusHeading() {
      if (heading?.isConnected && !host.hidden && !host.ownerDocument.querySelector("dialog[open]")) {
        heading.focus({ preventScroll: true });
      }
    },
    dispose() {
      dispose();
      heading = undefined;
    },
  };
}
