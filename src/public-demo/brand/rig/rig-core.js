import { TRACED_BASE } from "./traced-base.js";

// A restrained, closed-mouth smile shared by the two friendly expressions.
const SOFT_SMILE = Object.freeze([245,516,287,530,346,533,391,522]);

/** Matching numeric channels let every pose blend and retarget continuously. */
export const POSES = Object.freeze({
  skeptical: {
    leftBrow: [186,299,224,242,258,298,312,302,310,328,259,298,232,282,214,273,197,286,186,299],
    rightBrow: [348,316,375,333,407,275,465,335,442,321,414,308,389,325,371,338,355,335,348,316],
    leftEye: [245,324,100,18,3,-2], rightEye: [416,342,92,18,9,-2],
    mouth: [239,509,285,493,349,499,398,521], upperLip: [0], gaze: [0,0], crease: [1], head: [0],
  },
  welcome: {
    leftBrow: [186,285,214,253,265,245,303,277,290,286,256,267,231,270,211,270,198,277,186,285],
    rightBrow: [356,290,391,260,436,267,465,306,445,297,415,282,392,284,378,284,367,287,356,290],
    leftEye: [245,324,100,25,2,-3], rightEye: [416,339,92,25,5,-3],
    mouth: SOFT_SMILE, upperLip: [1], gaze: [0,0], crease: [0], head: [-1],
  },
  thinking: {
    leftBrow: [186,286,218,266,262,271,303,292,282,295,253,284,232,282,213,281,197,284,186,286],
    rightBrow: [356,277,391,226,439,246,465,287,441,272,413,252,389,258,374,261,365,270,356,277],
    leftEye: [245,324,100,18,1,-2], rightEye: [416,335,92,27,1,-4],
    mouth: [250,517,290,529,340,493,390,516], upperLip: [0], gaze: [11,-7], crease: [.3], head: [-2],
  },
  pleased: {
    leftBrow: [186,282,216,251,261,250,303,280,282,280,256,268,232,267,213,267,198,275,186,282],
    rightBrow: [356,290,388,263,436,267,465,303,441,294,414,282,391,283,376,283,365,287,356,290],
    leftEye: [245,324,100,0,1,-15], rightEye: [416,342,92,0,3,-15],
    mouth: SOFT_SMILE, upperLip: [1], gaze: [0,0], crease: [0], head: [1],
  },
  neutral: {
    leftBrow: [186,285,218,269,261,271,303,288,282,291,256,281,232,281,213,280,198,282,186,285],
    rightBrow: [356,300,387,283,432,292,465,314,442,309,414,298,391,298,376,298,365,299,356,300],
    leftEye: [245,324,100,24,2,-2], rightEye: [416,340,92,24,5,-2],
    mouth: [247,520,289,521,347,523,391,524], upperLip: [1], gaze: [0,0], crease: [0], head: [0],
  },
  concerned: {
    leftBrow: [186,295,218,282,269,254,305,261,304,281,265,276,232,291,214,296,197,296,186,295],
    rightBrow: [356,270,388,264,430,286,465,323,443,309,414,293,390,286,374,281,364,279,356,270],
    leftEye: [245,327,100,23,-2,0], rightEye: [416,343,92,23,5,0],
    mouth: [247,529,286,508,348,510,390,534], upperLip: [1], gaze: [0,2], crease: [0], head: [1],
  },
  surprised: {
    leftBrow: [186,263,214,228,264,229,303,262,282,259,256,245,232,246,213,247,198,255,186,263],
    rightBrow: [356,275,387,237,434,246,465,284,443,270,415,258,391,258,376,260,365,268,356,275],
    leftEye: [245,321,100,39,1,-2], rightEye: [416,337,92,39,3,-2],
    mouth: [268,523,300,516,334,535,369,527], upperLip: [1], gaze: [0,0], crease: [0], head: [.5],
  },
});

const clamp = value => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
const fmt = value => Number(value.toFixed(3));

export function blendPose(from, to, amount) {
  const t = clamp(amount);
  return Object.fromEntries(Object.keys(from).map(key => [key,
    from[key].map((value, i) => t === 0 ? value : t === 1 ? to[key][i] : value + (to[key][i] - value) * t),
  ]));
}

export function blinkAmount(progress) {
  const t = clamp(progress);
  if (t === 0 || t === 1) return 0;
  return Math.sin(Math.PI * t) ** 2;
}

export function eyePath([cx, cy, width, aperture, tilt, curve], blink = 0) {
  const open = aperture * (1 - clamp(blink));
  const left = cx - width / 2, right = cx + width / 2;
  return `M ${fmt(left)} ${fmt(cy-tilt)} C ${fmt(left+width*.22)} ${fmt(cy-open+curve)} ${fmt(right-width*.22)} ${fmt(cy-open+curve)} ${fmt(right)} ${fmt(cy+tilt)} C ${fmt(right-width*.22)} ${fmt(cy+open*.72+curve)} ${fmt(left+width*.22)} ${fmt(cy+open*.72+curve)} ${fmt(left)} ${fmt(cy-tilt)} Z`;
}

function upperLid(eye, blink) {
  return eyePath(eye, blink).split(" C ").slice(0, 2).join(" C ");
}

function browPath(values) {
  const v = values.map(fmt);
  return `M ${v[0]} ${v[1]} C ${v.slice(2,8).join(" ")} C ${v.slice(8,14).join(" ")} C ${v.slice(14,20).join(" ")} Z`;
}

export function mouthPath(values) {
  const v = values.map(fmt);
  return `M ${v[0]} ${v[1]} C ${v.slice(2).join(" ")}`;
}

/** Paint changes in place: no SVG replacement, crossfade, or raster layers. */
export function paintPose(root, pose, blink = 0, drift = 0) {
  const set = (name, attribute, value) => root.querySelector(`[data-rig="${name}"]`).setAttribute(attribute, value);
  set("head", "transform", `rotate(${fmt(pose.head[0]+drift)} 656 615)`);
  for (const side of ["left", "right"]) {
    const eye = pose[side+"Eye"];
    set(side+"-brow", "d", browPath(pose[side+"Brow"]));
    set(side+"-eye-clip", "d", eyePath(eye, blink));
    set(side+"-eye-white", "d", eyePath(eye, blink));
    set(side+"-lid", "d", upperLid(eye, blink));
    set(side+"-iris", "cx", fmt(eye[0] + pose.gaze[0]));
    set(side+"-iris", "cy", fmt(eye[1] + pose.gaze[1] - 1));
    set(side+"-eye-line", "transform", `translate(0 ${fmt((eye[1]-(side==="left"?324:342))*.5)})`);
  }
  set("mouth", "d", mouthPath(pose.mouth));
  const [sx,sy,c1x,c1y,c2x,c2y,ex,ey] = pose.mouth;
  const point = t => {
    const u = 1-t;
    return [u*u*u*sx+3*u*u*t*c1x+3*u*t*t*c2x+t*t*t*ex,
      u*u*u*sy+3*u*u*t*c1y+3*u*t*t*c2y+t*t*t*ey];
  };
  const [lx,ly] = point(.44), [cx,cy] = point(.5), [rx,ry] = point(.56);
  // A filled upper lip with a small Cupid's bow remains visible above the
  // closed-mouth seam. Its opacity also blends when changing expressions.
  set("upper-lip", "d", `${mouthPath(pose.mouth)} C ${ex-18} ${ey-8} ${rx+18} ${ry-10} ${rx} ${ry-10} Q ${cx} ${cy-5} ${lx} ${ly-10} C ${lx-18} ${ly-10} ${sx+18} ${sy-8} ${sx} ${sy} Z`);
  set("upper-lip", "opacity", fmt(pose.upperLip[0]));
  const middleY = (sy+3*c1y+3*c2y+ey)/8;
  set("lower-lip", "d", `M ${sx+25} ${sy+20} Q ${(sx+ex)/2} ${middleY+36} ${ex-28} ${ey+18} Q ${(sx+ex)/2} ${middleY+12} ${sx+25} ${sy+20} Z`);
  set("creases", "opacity", fmt(pose.crease[0]));
}

/** Traced static contours plus hand-built, topology-matched facial controls. */
export function svgMarkup(prefix) {
  if (!/^[a-zA-Z][\w-]*$/.test(prefix)) throw new TypeError("Invalid SVG ID prefix");
  // A single skin gradient spans both the static face and the feature ground,
  // avoiding visible patch edges as the moving brows and mouth uncover skin.
  const base = TRACED_BASE.replace(/fill="#([0-9a-f]{6})"/gi, (original, hex) => {
    const r = parseInt(hex.slice(0,2),16), g = parseInt(hex.slice(2,4),16);
    if (r > 120 && r < 205 && r > g+30) return `fill="url(#${prefix}-skin)"`;
    return original;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="180 10 960 1170" aria-hidden="true" focusable="false" part="svg">
  <defs>
    <linearGradient id="${prefix}-skin" x1="400" y1="300" x2="950" y2="1100" gradientUnits="userSpaceOnUse"><stop stop-color="#AF623E"/><stop offset=".5" stop-color="#B3633D"/><stop offset="1" stop-color="#AF603D"/></linearGradient>
    <clipPath id="${prefix}-left-eye"><path data-rig="left-eye-clip"/></clipPath>
    <clipPath id="${prefix}-right-eye"><path data-rig="right-eye-clip"/></clipPath>
    <mask id="${prefix}-static-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="1312" height="1199">
      <rect width="1312" height="1199" fill="white"/>
      <g fill="black">
        <rect x="370" y="385" width="310" height="225" rx="40"/>
        <rect x="690" y="440" width="280" height="210" rx="40"/>
        <ellipse cx="682" cy="464" rx="65" ry="80"/>
        <rect x="501" y="805" width="288" height="125" rx="30"/>
      </g>
    </mask>
  </defs>
  <g data-rig="head" fill="#102D28" stroke-linecap="round" stroke-linejoin="round">
    <g fill="url(#${prefix}-skin)" data-layer="feature-ground">
      <rect x="367" y="382" width="316" height="231" rx="43"/>
      <rect x="687" y="437" width="286" height="216" rx="43"/>
      <ellipse cx="682" cy="464" rx="68" ry="83"/>
      <rect x="498" y="802" width="294" height="131" rx="33"/>
    </g>
    <g data-layer="original-contours" mask="url(#${prefix}-static-mask)">${base}</g>
    <g data-layer="facial-controls" transform="matrix(1.84 0 0 1.69 56 -15)">
    <g data-layer="eyes">
      <path data-rig="left-eye-white" fill="#FFF0DB"/><path data-rig="right-eye-white" fill="#FFF0DB"/>
      <circle data-rig="left-iris" r="19" clip-path="url(#${prefix}-left-eye)"/>
      <circle data-rig="right-iris" r="19" clip-path="url(#${prefix}-right-eye)"/>
      <path data-rig="left-lid" fill="none" stroke="#102D28" stroke-width="9"/>
      <path data-rig="right-lid" fill="none" stroke="#102D28" stroke-width="9"/>
      <path data-rig="left-eye-line" d="M215 355 Q245 370 269 355 Q246 363 215 355 Z"/>
      <path data-rig="right-eye-line" d="M389 373 Q414 391 440 378 Q416 383 389 373 Z"/>
    </g>
    <g data-layer="brows" stroke="#102D28" stroke-width="4"><path data-rig="left-brow"/><path data-rig="right-brow"/></g>
    <g data-rig="creases" fill="none" stroke="#102D28" stroke-width="5">
      <path d="M303 266 Q318 282 315 297"/><path d="M332 257 Q346 278 337 297"/>
    </g>
    <path data-rig="upper-lip" fill="#8F482E"/>
    <path data-rig="lower-lip" fill="#914D2D" opacity=".8"/>
    <path data-rig="mouth" fill="none" stroke="#102D28" stroke-width="7"/>
    </g>
  </g>
</svg>`;
}
