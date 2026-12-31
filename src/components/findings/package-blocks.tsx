"use client";

import { useEffect, useRef } from "react";
import type { PackageFinding } from "../../lib/schemas/scan.ts";
import { blockZoom, fragment, maxBlocks, vertex } from "./blocks-shader.ts";
import { blockGrid } from "./view.ts";

type Verdict = PackageFinding["verdict"];

// Linear-light versions of the verdict colors in globals.css, in the intro film's crimson palette.
const colors: Record<Verdict, [number, number, number]> = {
  RED_KNOWN_ADVISORY: [0.95, 0.2, 0.26],
  ORANGE_SUSPICIOUS_RELEASE: [0.9, 0.42, 0.15],
  GREY_INCOMPLETE: [0.27, 0.17, 0.2],
  GREEN_NO_SIGNALS: [0.84, 0.74, 0.76],
};

// Reading the link status waits for the compiler, so the caller checks it later.
function build(gl: WebGL2RenderingContext): WebGLProgram | null {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  return program;
}

function start(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, program: WebGLProgram, list: Verdict[]) {
  const at = (name: string) => gl.getUniformLocation(program, name);
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, "corner");
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
  const dims = blockGrid(list.length);
  gl.uniform3fv(at("dims"), dims);
  gl.uniform1i(at("count"), list.length);
  gl.uniform3fv(at("colors"), list.flatMap(v => colors[v]));
  const size = at("size"), turn = at("turn"), open = at("open"), zoom = at("zoom");

  const still = matchMedia("(prefers-reduced-motion: reduce)");
  // Blocks arrive open, then close. Scrolling opens them again.
  const now = { x: -1.35, y: -0.2, open: 0.9 };
  const pointer = { x: 0, y: 0 };
  let frame = 0, last = 0, visible = true;

  function goal() {
    if (still.matches) return { x: -0.62, y: -0.48, open: 0.22 };
    const box = canvas.getBoundingClientRect();
    const top = box.top + scrollY;
    const p = Math.min(1, Math.max(0, scrollY / Math.max(1, top + box.height * 0.7)));
    return { x: -0.62 + p * 1.1 + pointer.x * 0.28, y: -0.48 + pointer.y * 0.16, open: 0.06 + p * 0.94 };
  }
  function draw(time: number) {
    frame = 0;
    if (!visible || gl.isContextLost()) return;
    const target = goal();
    const step = still.matches ? 1 : 1 - Math.exp(-Math.min(50, time - (last || time - 16)) / 190);
    last = time;
    let moving = false;
    for (const key of ["x", "y", "open"] as const) {
      now[key] += (target[key] - now[key]) * step;
      if (Math.abs(target[key] - now[key]) > 0.0008) moving = true;
    }
    gl.uniform2f(turn, now.x, now.y);
    gl.uniform1f(open, now.open);
    gl.uniform1f(zoom, blockZoom(dims, now, now.open, canvas.width, canvas.height));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    canvas.dataset.ready = "true";
    // Stop drawing once settled, so an idle page uses no GPU time.
    if (moving) request();
    else last = 0;
  }
  function request() { if (!frame) frame = requestAnimationFrame(draw); }
  function move(event: PointerEvent) {
    if (event.pointerType !== "mouse" || still.matches) return;
    pointer.x = event.clientX / innerWidth * 2 - 1;
    pointer.y = event.clientY / innerHeight * 2 - 1;
    request();
  }
  const resize = new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    const scale = Math.min(devicePixelRatio, 2, Math.sqrt(640000 / (w * h)));
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(size, canvas.width, canvas.height);
    request();
  });
  const watch = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (visible) request(); });
  const lost = () => { delete canvas.dataset.ready; };
  resize.observe(canvas);
  watch.observe(canvas);
  canvas.addEventListener("webglcontextlost", lost);
  addEventListener("scroll", request, { passive: true });
  addEventListener("pointermove", move, { passive: true });
  still.addEventListener("change", request);
  return () => {
    cancelAnimationFrame(frame);
    resize.disconnect();
    watch.disconnect();
    canvas.removeEventListener("webglcontextlost", lost);
    removeEventListener("scroll", request);
    removeEventListener("pointermove", move);
    still.removeEventListener("change", request);
    gl.deleteBuffer(buffer);
  };
}

export function PackageBlocks({ verdicts, caption }: { verdicts: Verdict[]; caption?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const shown = verdicts.slice(0, maxBlocks);
  const kinds = shown.join();

  useEffect(() => {
    const canvas = ref.current;
    const gl = canvas?.getContext("webgl2", { alpha: true, premultipliedAlpha: true, powerPreference: "low-power" });
    // The picture repeats the counts, so drop it when WebGL is unavailable.
    const hide = () => { if (canvas?.parentElement) canvas.parentElement.hidden = true; };
    const program = gl && build(gl);
    if (!canvas || !program) return hide();
    const parallel = gl.getExtension("KHR_parallel_shader_compile");
    let stop = () => {};
    let waiting = 0;
    function check() {
      if (parallel && !gl!.getProgramParameter(program!, parallel.COMPLETION_STATUS_KHR)) {
        waiting = requestAnimationFrame(check);
      } else if (gl!.getProgramParameter(program!, gl!.LINK_STATUS)) {
        stop = start(canvas!, gl!, program!, kinds.split(",") as Verdict[]);
      } else hide();
    }
    waiting = requestAnimationFrame(check);
    return () => { cancelAnimationFrame(waiting); stop(); gl.deleteProgram(program); };
  }, [kinds]);

  if (!shown.length) return null;
  return (
    <figure className="blocks">
      <canvas ref={ref} aria-hidden="true" />
      <figcaption>
        {caption ?? <>{verdicts.length > maxBlocks ? `The ${maxBlocks} most urgent of ${verdicts.length} dependency entries, one per block.`
          : "One block for each dependency entry."} The core color follows the verdict.</>}
      </figcaption>
    </figure>
  );
}
