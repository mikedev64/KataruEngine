// Sellos Symbol en RAM (nunca se serializan en .katc ni en JSON).

export const KATARU_UI_FRAME = Symbol("kataru.ui.frame");
export const KATARU_UI_WIDGET = Symbol("kataru.ui.widget");

export type DialogueFramePayload = {
  $$typeof: typeof KATARU_UI_FRAME;
  kind: "DIALOGUE";
  sceneId: string;
  ip: number;
  characterId: string;
  speakerName: string;
  speakerColor: string;
  text: string;
  rawText: string;
};

export type ChoiceFrameOption = {
  index: number;
  label: string;
  targetIp: number;
};

export type ChoiceFramePayload = {
  $$typeof: typeof KATARU_UI_FRAME;
  kind: "CHOICE";
  sceneId: string;
  ip: number;
  options: ChoiceFrameOption[];
};

export type UIFramePayload = DialogueFramePayload | ChoiceFramePayload;

export type UIWidgetPayload = {
  $$typeof: typeof KATARU_UI_WIDGET;
  widgetId: string;
  props: Record<string, unknown>;
};

export type UIPayload = UIFramePayload | UIWidgetPayload;

export function createWidgetUI(
  widgetId: string,
  props: Record<string, unknown> = {},
): UIWidgetPayload {
  return {
    $$typeof: KATARU_UI_WIDGET,
    widgetId,
    props: { ...props },
  };
}

export function isUIFrame(value: unknown): value is UIFramePayload {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as { $$typeof?: unknown; kind?: unknown };
  return (
    candidate.$$typeof === KATARU_UI_FRAME &&
    (candidate.kind === "DIALOGUE" || candidate.kind === "CHOICE")
  );
}

export function isUIWidget(value: unknown): value is UIWidgetPayload {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return (value as { $$typeof?: unknown }).$$typeof === KATARU_UI_WIDGET;
}
