export type LessonWindowStatus = "disabled" | "before" | "open" | "closed";

/** 입장 시작은 포함하고 종료 시각은 포함하지 않는다. */
export function lessonStatusAt(now: number, startMs: number, endMs: number): LessonWindowStatus {
  if (now < startMs) return "before";
  if (now < endMs) return "open";
  return "closed";
}
