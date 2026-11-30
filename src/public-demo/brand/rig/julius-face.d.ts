/// <reference lib="dom" />
export class JuliusFace extends HTMLElement {
  expression: "skeptical" | "thinking" | "welcome" | "pleased";
  setExpression(name: JuliusFace["expression"], options?: { duration?: number }): void;
  blink(): boolean;
  exportSvg(): string;
}
