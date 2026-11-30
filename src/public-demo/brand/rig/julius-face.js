import { POSES, blendPose, blinkAmount, paintPose, svgMarkup } from "./rig-core.js";

let instance = 0;
const copy = pose => blendPose(pose, pose, 0);
const durationMs = value => Number.isFinite(Number(value)) ? Math.min(2000, Math.max(0, Number(value))) : 480;

export class JuliusFace extends HTMLElement {
  static observedAttributes = ["expression", "idle", "motion", "paused", "label", "decorative"];

  constructor() {
    super();
    this.attachShadow({mode:"open"});
    this._id = "julius-rig-" + ++instance;
    this._pose = copy(POSES.skeptical);
    this._target = "skeptical";
    this._raf = 0;
    this._inViewport = true;
    this._media = matchMedia("(prefers-reduced-motion: reduce)");
    this._tick = now => {
      this._raf = 0;
      this._sample(now);
      this._draw(now);
      this._queue();
    };
    this._environmentChanged = () => {
      if (this._motionOff || document.hidden || !this._inViewport) this._settle();
      this._draw(performance.now());
      this._queue();
    };
  }

  connectedCallback() {
    if (!this._ready) {
      // External styling keeps strict style-src 'self' apps free of inline CSS.
      const stylesheet = this.getAttribute("stylesheet");
      const style = document.createElement(stylesheet ? "link" : "style");
      if (stylesheet) { style.rel = "stylesheet"; style.href = stylesheet; }
      else style.textContent = ":host{display:inline-block;width:var(--julius-size,320px);max-width:100%;aspect-ratio:1;vertical-align:middle}svg{display:block;width:100%;height:100%;overflow:visible}";
      this.shadowRoot.innerHTML = svgMarkup(this._id);
      this.shadowRoot.prepend(style);
      this._ready = true;
    }
    this._target = Object.hasOwn(POSES, this.getAttribute("expression")) ? this.getAttribute("expression") : "skeptical";
    this._pose = copy(POSES[this._target]);
    this._nextBlink = performance.now() + 3200 + Math.random()*2200;
    this._media.addEventListener("change", this._environmentChanged);
    document.addEventListener("visibilitychange", this._environmentChanged);
    if (typeof IntersectionObserver !== "undefined") {
      this._observer = new IntersectionObserver(([entry]) => {
        this._inViewport = entry.isIntersecting;
        this._environmentChanged();
      });
      this._observer.observe(this);
    }
    this._label();
    this._draw(performance.now());
    this._queue();
  }

  disconnectedCallback() {
    cancelAnimationFrame(this._raf);
    this._raf = 0;
    this._transition = null;
    this._blinkStart = null;
    this._observer?.disconnect();
    this._media.removeEventListener("change", this._environmentChanged);
    document.removeEventListener("visibilitychange", this._environmentChanged);
  }

  attributeChangedCallback(name, oldValue, newValue) {
    if (oldValue === newValue || !this.isConnected) return;
    if (name === "expression" && !this._reflecting) {
      this.setExpression(Object.hasOwn(POSES, newValue) ? newValue : "skeptical");
    } else if (name === "label" || name === "decorative") {
      this._label();
    } else {
      this._environmentChanged();
    }
  }

  get _motionOff() {
    return this._media.matches || this.getAttribute("motion") === "off" || this.hasAttribute("paused");
  }

  get expression() { return this._target; }
  set expression(name) { this.setExpression(name); }

  /** Retarget from the currently rendered geometry, including mid-transition. */
  setExpression(name, {duration = this.getAttribute("duration") ?? 480} = {}) {
    if (!Object.hasOwn(POSES, name)) throw new RangeError(`Unknown Julius expression: ${name}`);
    const now = performance.now();
    this._sample(now);
    this._target = name;
    this._reflecting = true;
    this.setAttribute("expression", name);
    this._reflecting = false;
    this._label();
    const ms = durationMs(duration);
    if (!this.isConnected || this._motionOff || !this._inViewport || document.hidden || !ms) {
      this._transition = {to:name};
      this._settle();
    } else {
      this._transition = {from:copy(this._pose), to:name, start:now, duration:ms};
    }
    this._draw(now);
    this._queue();
  }

  blink() {
    if (!this.isConnected || this._motionOff || !this._inViewport || document.hidden) return false;
    this._blinkStart = performance.now();
    this._queue();
    return true;
  }

  /** A vector snapshot suitable for saving as .svg or using as an <img>. */
  exportSvg() {
    const svg = this.shadowRoot.querySelector("svg").cloneNode(true);
    svg.removeAttribute("aria-hidden");
    svg.removeAttribute("part");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", this.getAttribute("aria-label") || "Julius");
    return new XMLSerializer().serializeToString(svg);
  }

  get animationState() {
    return {expression:this._target, transitioning:Boolean(this._transition), blinking:this._blinkStart != null,
      reducedMotion:this._media.matches, running:Boolean(this._raf), pose:copy(this._pose)};
  }

  _sample(now) {
    if (this._transition?.start != null) {
      const t = Math.min(1, Math.max(0, (now-this._transition.start)/this._transition.duration));
      this._pose = blendPose(this._transition.from, POSES[this._target], t*t*(3-2*t));
      if (t === 1) this._settle();
    }
    if (this._blinkStart != null && now-this._blinkStart >= 180) {
      this._blinkStart = null;
      this._nextBlink = now + 3200 + Math.random()*2200;
    }
    if (this.hasAttribute("idle") && this._blinkStart == null && now >= this._nextBlink && !this._motionOff) {
      this._blinkStart = now;
    }
  }

  _settle() {
    const changed = Boolean(this._transition);
    this._pose = copy(POSES[this._target]);
    this._transition = null;
    this._blinkStart = null;
    cancelAnimationFrame(this._raf);
    this._raf = 0;
    if (changed) this.dispatchEvent(new CustomEvent("expression-settled", {detail:{expression:this._target},bubbles:true,composed:true}));
  }

  _draw(now) {
    if (!this._ready) return;
    const blink = this._blinkStart == null || this._motionOff ? 0 : blinkAmount((now-this._blinkStart)/180);
    const drift = this.hasAttribute("idle") && !this._motionOff ? Math.sin(now/1800)*.45 : 0;
    paintPose(this.shadowRoot, this._pose, blink, drift);
  }

  _queue() {
    if (this._raf || !this.isConnected || this._motionOff || document.hidden || !this._inViewport) return;
    if (this._transition || this._blinkStart != null || this.hasAttribute("idle")) this._raf = requestAnimationFrame(this._tick);
  }

  _label() {
    this.setAttribute("role", this.hasAttribute("decorative") ? "presentation" : "img");
    this.setAttribute("aria-label", this.getAttribute("label") || `Julius: ${this._target} expression`);
    if (this.hasAttribute("decorative")) this.setAttribute("aria-hidden", "true");
    else this.removeAttribute("aria-hidden");
  }
}

if (!customElements.get("julius-face")) customElements.define("julius-face", JuliusFace);
