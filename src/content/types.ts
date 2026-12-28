import type { CommandCandidate } from "./commands";

export interface Point {
    x: number;
    y: number;
}

export interface HintItem {
    el: HTMLElement;
    label: string;
    badge: HTMLSpanElement;
    prefix: HTMLSpanElement;
    rest: HTMLSpanElement;
    dead: boolean;
}

export type HintAction = "open" | "background" | "select" | "yank-url" | "yank-markdown";

export interface HintState {
    action: HintAction;
    items: HintItem[];
    buffer: string;
    layer: HTMLDivElement;
}

export interface SelectionRange {
    range: Range;
    text: string;
    link: HTMLElement | null;
}

export interface SelectionState {
    ranges: SelectionRange[];
    active: number;
    el: HTMLElement;
    range: Range;
    text: string;
    link: HTMLElement | null;
}

export interface CommandCompletionState {
    start: number;
    end: number;
    candidates: CommandCandidate[];
    index: number;
}

export interface PlaceResult {
    url: string;
    title: string;
    source: "history" | "bookmark";
}

export interface CommandPrompt {
    kind: "url" | "command" | "regex";
    regexMode: "select" | "split" | null;
    bar: HTMLDivElement;
    input: HTMLInputElement;
    prefix: HTMLSpanElement;
    hint: HTMLSpanElement;
    newTab: boolean;
    completion: CommandCompletionState | null;
}

export interface HelpOverlay {
    root: HTMLDivElement;
}

export interface MarkPosition {
    scrollTop: number;
    scrollLeft: number;
    url: string;
}

export interface FindMatch {
    range: Range;
    link: HTMLElement | null;
}

export interface FindState {
    open: boolean;
    query: string;
    direction: 1 | -1;
    matches: FindMatch[];
    active: number;
    bar: HTMLDivElement;
    prefix: HTMLSpanElement;
    input: HTMLInputElement;
    count: HTMLSpanElement;
    index: HTMLDivElement;
    ticks: HTMLSpanElement[];
    focus: HTMLDivElement;
    crosshair: HTMLDivElement;
    linkBadge: HTMLDivElement;
}

export interface FindEditSnapshot {
    query: string;
    active: number;
    direction: 1 | -1;
}

export interface StatusBar {
    root: HTMLDivElement;
    mode: HTMLSpanElement;
    preset: HTMLSpanElement;
    title: HTMLSpanElement;
    site: HTMLSpanElement;
    findButton: HTMLSpanElement;
    info: HTMLSpanElement;
}

export const MODE_LABELS = {
    normal: "NOR",
    insert: "INS",
    hint: "HINT",
    find: "FIND",
    select: "SEL",
    command: "CMD",
    help: "HELP",
    off: "OFF",
} as const;

export type Mode = keyof typeof MODE_LABELS;
