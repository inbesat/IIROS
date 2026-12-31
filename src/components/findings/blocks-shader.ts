export const maxBlocks = 27;

/**
 * How far to zoom out so every corner of the tower stays inside the canvas. 1 when it already fits.
 * Repeats the camera in main() below, so the two must change together.
 */
export function blockZoom(dims: [number, number, number], turn: { x: number; y: number }, open: number, width: number, height: number): number {
  const away = Math.max(...dims) * 2.75 + 2.1, lens = 5.5 / (1 + open * 0.55), short = Math.min(width, height);
  const [x, y, z] = dims.map((n, axis) => (n - 1) / 2 * (1 + open * 0.55) + 0.43 + (axis === 1 ? open * 0.26 : 0));
  const cy = Math.cos(turn.x), sy = Math.sin(turn.x), cx = Math.cos(turn.y), sx = Math.sin(turn.y);
  let needed = 0;
  for (const px of [-x, x]) for (const py of [-y, y]) for (const pz of [-z, z]) {
    const across = cy * px - sy * pz, back = sy * px + cy * pz;
    const scale = lens / (away + sx * py - cx * back);
    needed = Math.max(needed, Math.abs(across * scale) * short / width, Math.abs((cx * py + sx * back) * scale) * short / height);
  }
  return Math.max(1, needed / 0.95);
}

export const vertex = `#version 300 es
in vec2 corner;
void main() { gl_Position = vec4(corner, 0.0, 1.0); }`;

// Ray-marched glass blocks. Each block is a two-part shell around a colored core.
export const fragment = `#version 300 es
precision highp float;
uniform vec2 size;
uniform vec2 turn;
uniform float open;
uniform float zoom;
uniform vec3 dims;
uniform int count;
uniform vec3 colors[${maxBlocks}];
out vec4 result;

const float HALF = 0.43;
const float ROUND = 0.07;

float spacing() { return 1.0 + open * 0.55; }

vec3 local(vec3 p, out int index) {
  vec3 middle = (dims - 1.0) * 0.5;
  vec3 cell = clamp(floor(p / spacing() + middle + 0.5), vec3(0.0), dims - 1.0);
  index = int(cell.x + (dims.z - 1.0 - cell.z) * dims.x + (dims.y - 1.0 - cell.y) * dims.x * dims.z);
  return p - (cell - middle) * spacing();
}

float shell(vec3 p) {
  int index;
  vec3 q = local(p, index);
  if (index >= count) return max(0.06, spacing() - HALF - max(abs(q.x), max(abs(q.y), abs(q.z))));
  q.y = abs(q.y) - open * 0.26;
  q.y -= HALF * 0.5;
  vec3 e = abs(q) - vec3(HALF, HALF * 0.5, HALF) + ROUND;
  return length(max(e, 0.0)) + min(max(e.x, max(e.y, e.z)), 0.0) - ROUND;
}

float core(vec3 p, out int index) {
  vec3 q = local(p, index);
  if (index >= count) return 1.0;
  vec3 e = abs(q) - 0.115;
  return length(max(e, 0.0)) - 0.035;
}

// Loops keep the distance functions from being inlined four times, which compiles far faster.
vec3 shellNormal(vec3 p) {
  vec3 n = vec3(0.0);
  for (int i = min(count, 0); i < 4; i++) {
    vec3 e = 0.5773 * (2.0 * vec3((((i + 3) >> 1) & 1), ((i >> 1) & 1), (i & 1)) - 1.0);
    n += e * shell(p + 0.0015 * e);
  }
  return normalize(n);
}

vec3 coreNormal(vec3 p) {
  int k;
  vec3 n = vec3(0.0);
  for (int i = min(count, 0); i < 4; i++) {
    vec3 e = 0.5773 * (2.0 * vec3((((i + 3) >> 1) & 1), ((i >> 1) & 1), (i & 1)) - 1.0);
    n += e * core(p + 0.0015 * e, k);
  }
  return normalize(n);
}

// A dark crimson studio: one warm overhead panel and two side strips, matching the intro film.
vec3 studio(vec3 d) {
  vec3 c = mix(vec3(0.006, 0.002, 0.003), vec3(0.052, 0.018, 0.025), smoothstep(-0.5, 1.0, d.y));
  float top = smoothstep(0.70, 0.78, d.y) * smoothstep(0.62, 0.50, abs(d.x + 0.1));
  float left = smoothstep(0.13, 0.08, abs(d.x + 0.70)) * smoothstep(0.70, 0.45, abs(d.y - 0.05));
  float right = smoothstep(0.05, 0.02, abs(d.x - 0.78)) * smoothstep(0.85, 0.50, abs(d.y));
  float low = smoothstep(0.10, 0.02, abs(d.y + 0.62)) * smoothstep(0.8, 0.2, abs(d.x));
  return c + top * vec3(2.05, 1.88, 1.94) + left * vec3(1.5, 0.36, 0.44) + right * vec3(1.7, 1.0, 0.95) + low * 0.22;
}

vec3 shadeCore(vec3 p, vec3 d, int index) {
  vec3 n = coreNormal(p);
  float light = 0.55 + 0.45 * max(dot(n, normalize(vec3(-0.4, 0.8, 0.5))), 0.0);
  float edge = pow(1.0 - max(dot(n, -d), 0.0), 3.0);
  return colors[index] * light + studio(reflect(d, n)) * (0.06 + 0.3 * edge);
}

mat3 rotation(vec2 a) {
  float cy = cos(a.x), sy = sin(a.x), cx = cos(a.y), sx = sin(a.y);
  return mat3(cy, 0.0, -sy, 0.0, 1.0, 0.0, sy, 0.0, cy) * mat3(1.0, 0.0, 0.0, 0.0, cx, sx, 0.0, -sx, cx);
}

void main() {
  vec2 uv = (gl_FragCoord.xy * 2.0 - size) / min(size.x, size.y) * zoom;
  float extent = max(dims.x, max(dims.y, dims.z));
  mat3 r = rotation(turn);
  float away = extent * 2.75 + 2.1;
  vec3 origin = r * vec3(0.0, 0.0, away);
  vec3 d = r * normalize(vec3(uv, -5.5 / (1.0 + open * 0.55)));

  float t = max(0.0, away - extent * 1.9 - 0.6);
  float far = away + extent * 1.9 + 0.6;
  float nearest = 1.0;
  int index = 0;
  bool hitCore = false, hit = false;
  for (int i = 0; i < 72; i++) {
    vec3 p = origin + d * t;
    float a = shell(p);
    float b = core(p, index);
    float m = min(a, b);
    nearest = min(nearest, m / t);
    if (m < 0.0012) { hit = true; hitCore = b < a; break; }
    t += m * 0.92;
    if (t > far) break;
  }
  float pixel = zoom / (min(size.x, size.y) * 2.7);
  if (!hit) {
    float rim = 1.0 - smoothstep(0.0, pixel * 1.5, nearest);
    result = vec4(vec3(0.38, 0.25, 0.28) * rim, rim);
    return;
  }

  vec3 p = origin + d * t;
  int owner;
  local(p, owner);
  vec3 tint = colors[owner];
  if (hitCore) { result = vec4(pow(shadeCore(p, d, owner), vec3(0.4545)), 1.0); return; }

  vec3 n = shellNormal(p);
  float fresnel = 0.04 + 0.96 * pow(1.0 - max(dot(n, -d), 0.0), 5.0);
  vec3 ray = refract(d, n, 1.0 / 1.4);
  vec3 q = p - n * 0.006;
  vec3 red = ray, blue = ray;
  vec3 through = vec3(0.0);
  float path = 0.0, glass = 0.0;
  bool inside = true, found = false;
  // One walk through the block, out of it, and on through an open gap to the core.
  for (int i = 0; i < 52; i++) {
    int k;
    float b = core(q, k);
    if (b < 0.0025) { through = shadeCore(q, ray, k); found = true; break; }
    float a = shell(q);
    if (inside && a > 0.0 && path > 0.02) {
      vec3 m = -shellNormal(q);
      vec3 leaving = refract(ray, m, 1.4);
      if (dot(leaving, leaving) < 0.01) leaving = reflect(ray, m);
      red = refract(ray, m, 1.32);
      blue = refract(ray, m, 1.47);
      if (dot(red, red) < 0.01) red = leaving;
      if (dot(blue, blue) < 0.01) blue = leaving;
      ray = leaving;
      inside = false;
      q += ray * 0.01;
      continue;
    }
    float s = inside ? max(min(b, abs(a)), 0.008) : max(b, 0.008);
    if (inside) glass += s;
    path += s;
    q += ray * s;
    if (path > 2.4) break;
  }
  if (!found) through = vec3(studio(red).r, studio(ray).g, studio(blue).b);
  vec3 color = through * mix(vec3(0.98, 0.93, 0.94), mix(vec3(1.0), tint, 0.7), clamp(glass * 1.2, 0.0, 1.0));
  color += tint * 0.02;
  color = mix(color, studio(reflect(d, n)), clamp(fresnel + 0.05, 0.0, 1.0));
  // A faint edge keeps clear glass legible against the dark page.
  color += vec3(0.15, 0.08, 0.095) * pow(1.0 - max(dot(n, -d), 0.0), 2.0);
  result = vec4(pow(color / (1.0 + color * 0.25), vec3(0.4545)), 1.0);
}`;
