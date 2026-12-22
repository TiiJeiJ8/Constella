<template>
  <Transition :css="false" @enter="enter" @leave="leave">
    <slot />
  </Transition>
</template>

<script setup lang="ts">
import "./SurfaceTransition.css";
import { getCurrentInstance, nextTick, onBeforeUnmount, onMounted } from "vue";

const props = defineProps<{
  open: boolean;
  origin: string;
  name: string;
  symbol: string;
  destination: string;
}>();

type Box = { x: number; y: number; width: number; height: number };
type Snapshot = {
  box: Box;
  radius: string;
  clip: string;
  opacity: string;
  skinOpacity: string;
  returnFocus: boolean;
  moveFocus: boolean;
  symbol?: Box;
};
const emit = defineEmits<{ (event: "toggle"): void }>();
const instance = getCurrentInstance();
let running: {
  sample: () => Snapshot;
  cancel: () => void;
  finish: () => void;
} | null = null;
const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
let knownPanel: HTMLElement | null = null;
const trigger = () =>
  knownPanel
    ?.closest(".canvas-view")
    ?.querySelector<HTMLElement>(props.origin) ||
  Array.from(document.querySelectorAll<HTMLElement>(props.origin)).find(
    (element) => element.getClientRects().length > 0,
  ) ||
  null;
let restoreFromPanel = false;
const trackPointer = (event: Event) => {
  restoreFromPanel = Boolean(knownPanel?.contains(event.target as Node));
};
const trackFocus = (event: FocusEvent) => {
  if (props.open && knownPanel?.contains(event.target as Node))
    restoreFromPanel = true;
};
const bounds = (element: Element): Box => {
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x, y, width, height };
};
function hideTrigger(hidden: boolean) {
  const element = trigger();
  if (!element) return;
  element.toggleAttribute("data-surface-hidden", hidden);
  element.inert = hidden;
}
function animate(element: Element, done: () => void, opening: boolean) {
  const panel = element as HTMLElement;
  knownPanel = panel;
  const origin = trigger();
  const previous = running?.sample();
  running?.cancel();
  panel.dataset.motionSurface = props.name;
  panel.dataset.motionState = opening ? "opening" : "closing";
  const returnFocus =
    panel.contains(document.activeElement) ||
    restoreFromPanel ||
    Boolean(previous?.returnFocus);
  restoreFromPanel = false;
  const moveFocus = Boolean(
    origin?.contains(document.activeElement) || previous?.moveFocus,
  );
  hideTrigger(true);
  panel.inert = true;

  const finish = () => {
    panel.inert = !opening;
    panel.dataset.motionState = opening ? "open" : "closed";
    hideTrigger(opening);
    done();
    // Let Vue finish v-show and the trigger's declarative state first.
    nextTick(() => {
      if (props.open !== opening || running) return;
      if (opening && moveFocus) panel.focus({ preventScroll: true });
      if (
        !opening &&
        returnFocus &&
        (document.activeElement === document.body ||
          panel.contains(document.activeElement))
      )
        origin?.focus({ preventScroll: true });
    });
  };
  if (!origin || reduced.matches) {
    finish();
    return;
  }

  const sourceSymbol = origin.querySelector<HTMLElement | SVGElement>(
    props.symbol,
  );
  const targetSymbol = panel.querySelector<HTMLElement | SVGElement>(
    props.destination,
  );
  const target = bounds(panel);
  const anchor = bounds(origin);
  const panelStyle = getComputedStyle(panel);
  const originStyle = getComputedStyle(origin);
  const initial = previous?.box || (opening ? anchor : target);
  const final = opening ? target : anchor;
  const initialRadius =
    previous?.radius ||
    (opening ? originStyle.borderRadius : panelStyle.borderRadius);
  const finalRadius = opening
    ? panelStyle.borderRadius
    : originStyle.borderRadius;
  const duration = opening ? 320 : 240;
  const timing: KeyframeAnimationOptions = {
    duration,
    easing: "cubic-bezier(0.22, 1, 0.36, 1)",
    fill: "both",
  };
  const level = Number.parseInt(panelStyle.zIndex) || 90;
  const shell = document.createElement("div");
  shell.className = "surface-transition-shell";
  shell.dataset.motionProxy = props.name;
  shell.setAttribute("aria-hidden", "true");
  shell.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    event.stopPropagation();
    emit("toggle");
  });
  Object.assign(shell.style, {
    zIndex: String(level + 1),
    background: panelStyle.background,
    border: panelStyle.border,
    boxShadow: panelStyle.boxShadow,
    backdropFilter: panelStyle.backdropFilter,
  });
  panel.parentElement!.append(shell);
  const skin = document.createElement("div");
  skin.className = "surface-transition-skin";
  skin.style.background = originStyle.background;
  shell.append(skin);

  const saved: [string, string][] = [
    "clipPath",
    "opacity",
    "zIndex",
    "willChange",
    "background",
    "borderColor",
    "boxShadow",
    "backdropFilter",
  ].map((property) => [property, panel.style[property as "opacity"]]);
  panel.style.zIndex = String(level + 2);
  panel.style.willChange = "clip-path, opacity";
  panel.style.background = "transparent";
  panel.style.borderColor = "transparent";
  panel.style.boxShadow = "none";
  panel.style.backdropFilter = "none";
  const inset = (box: Box, radius: string) =>
    "inset(" +
    [
      box.y - target.y,
      target.x + target.width - box.x - box.width,
      target.y + target.height - box.y - box.height,
      box.x - target.x,
    ]
      .map((value) => value.toFixed(2) + "px")
      .join(" ") +
    " round " +
    radius +
    ")";
  const fullClip = inset(target, panelStyle.borderRadius);
  const anchorClip = inset(anchor, originStyle.borderRadius);
  const animations = [
    shell.animate(
      [
        {
          left: initial.x + "px",
          top: initial.y + "px",
          width: initial.width + "px",
          height: initial.height + "px",
          borderRadius: initialRadius,
        },
        {
          left: final.x + "px",
          top: final.y + "px",
          width: final.width + "px",
          height: final.height + "px",
          borderRadius: finalRadius,
        },
      ],
      timing,
    ),
    skin.animate(
      {
        opacity: [
          previous?.skinOpacity ?? (opening ? "1" : "0"),
          opening ? "0" : "1",
        ],
      },
      timing,
    ),
    panel.animate(
      [
        {
          clipPath: previous?.clip || (opening ? anchorClip : fullClip),
          opacity: previous?.opacity || (opening ? 0 : 1),
        },
        {
          clipPath: opening ? fullClip : anchorClip,
          opacity: opening ? 1 : 0,
        },
      ],
      timing,
    ),
  ];
  let ghost: HTMLElement | SVGElement | undefined;
  const symbolVisibility = targetSymbol?.style.visibility ?? "";
  if (sourceSymbol && targetSymbol) {
    const from =
      previous?.symbol || bounds(opening ? sourceSymbol : targetSymbol);
    const to = bounds(opening ? targetSymbol : sourceSymbol);
    // Arrive with the destination glyph already painted, including when reversing.
    const glyph = opening ? targetSymbol : sourceSymbol;
    ghost = glyph.cloneNode(true) as HTMLElement | SVGElement;
    // Ancestor-dependent scoped SVG rules no longer match after moving the clone.
    if (glyph instanceof SVGElement) {
      const originals = [glyph, ...glyph.querySelectorAll<SVGElement>("*")];
      const copies = [ghost, ...ghost.querySelectorAll<SVGElement>("*")];
      const properties = [
        "fill",
        "fill-opacity",
        "fill-rule",
        "stroke",
        "stroke-width",
        "stroke-opacity",
        "stroke-linecap",
        "stroke-linejoin",
        "stroke-dasharray",
        "color",
      ];
      originals.forEach((original, index) => {
        const style = getComputedStyle(original);
        const copy = copies[index] as SVGElement;
        for (const property of properties)
          copy.style.setProperty(property, style.getPropertyValue(property));
      });
    }
    ghost.removeAttribute("id");
    ghost.setAttribute("aria-hidden", "true");
    ghost.classList.add("surface-transition-symbol");
    Object.assign(ghost.style, {
      position: "fixed",
      margin: "0",
      pointerEvents: "none",
      zIndex: String(level + 3),
      color: getComputedStyle(glyph).color,
    });
    panel.parentElement!.append(ghost);
    targetSymbol.style.visibility = "hidden";
    animations.push(
      ghost.animate(
        [
          {
            left: from.x + "px",
            top: from.y + "px",
            width: from.width + "px",
            height: from.height + "px",
          },
          {
            left: to.x + "px",
            top: to.y + "px",
            width: to.width + "px",
            height: to.height + "px",
          },
        ],
        timing,
      ),
    );
  }
  let completed = false;
  const cleanup = () => {
    for (const animation of animations) animation.cancel();
    shell.remove();
    ghost?.remove();
    if (targetSymbol && ghost) targetSymbol.style.visibility = symbolVisibility;
    for (const [property, value] of saved)
      panel.style[property as "opacity"] = value;
    running = null;
  };
  const complete = () => {
    if (completed) return;
    completed = true;
    cleanup();
    finish();
  };
  running = {
    sample: () => ({
      box: bounds(shell),
      radius: getComputedStyle(shell).borderRadius,
      clip: getComputedStyle(panel).clipPath,
      opacity: getComputedStyle(panel).opacity,
      skinOpacity: getComputedStyle(skin).opacity,
      returnFocus,
      moveFocus,
      ...(ghost ? { symbol: bounds(ghost) } : {}),
    }),
    cancel: () => {
      completed = true;
      cleanup();
    },
    finish: complete,
  };
  Promise.all(animations.map((animation) => animation.finished))
    .then(complete)
    .catch(() => undefined);
}
const enter = (element: Element, done: () => void) =>
  animate(element, done, true);
const leave = (element: Element, done: () => void) =>
  animate(element, done, false);
const settle = () => running?.finish();
const escape = (event: KeyboardEvent) => {
  if (props.open && event.key === "Escape" && !event.defaultPrevented) {
    if (
      CSS.supports("selector(:open)") &&
      knownPanel?.querySelector("select:open")
    )
      return;
    event.preventDefault();
    emit("toggle");
  }
};
onMounted(async () => {
  await nextTick();
  const element = instance?.subTree.el;
  if (element instanceof HTMLElement && !running) {
    knownPanel = element;
    element.dataset.motionSurface = props.name;
    element.dataset.motionState = props.open ? "open" : "closed";
    element.inert = !props.open;
  }
  hideTrigger(props.open);
  reduced.addEventListener("change", settle);
  window.addEventListener("resize", settle);
  window.addEventListener("keydown", escape);
  document.addEventListener("pointerdown", trackPointer, true);
  document.addEventListener("focusin", trackFocus);
});
onBeforeUnmount(() => {
  running?.cancel();
  hideTrigger(false);
  reduced.removeEventListener("change", settle);
  window.removeEventListener("resize", settle);
  window.removeEventListener("keydown", escape);
  document.removeEventListener("pointerdown", trackPointer, true);
  document.removeEventListener("focusin", trackFocus);
});
</script>
