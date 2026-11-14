"use client";

import { useEffect, useRef } from "react";
import { useReducedMotion } from "motion/react";

/** Four RGB stops, dark to light: warm stone. */
const STONE = [
  [0.22, 0.21, 0.2],
  [0.58, 0.53, 0.48],
  [0.86, 0.8, 0.71],
  [0.97, 0.95, 0.91],
];

const VERTEX = `
  attribute vec2 position;
  void main() {
    gl_Position = vec4(position, 0.0, 1.0);
  }
`;

const FRAGMENT = `
  precision highp float;
  uniform vec2 resolution;
  uniform float time;
  uniform float seed;
  uniform vec3 c0;
  uniform vec3 c1;
  uniform vec3 c2;
  uniform vec3 c3;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float value = 0.0;
    float amplitude = 0.5;
    for (int i = 0; i < 4; i++) {
      value += amplitude * noise(p);
      p *= 2.0;
      amplitude *= 0.5;
    }
    return value;
  }

  void main() {
    vec2 uv = gl_FragCoord.xy / resolution;
    float aspect = resolution.x / resolution.y;
    float t = time * 0.025;
    vec2 p = vec2(uv.x * aspect, uv.y) + seed * 3.7;

    vec2 warp = vec2(
      fbm(p * 0.9 + vec2(t, -t)),
      fbm(p * 0.9 + vec2(4.1, 2.3) - t)
    ) - 0.5;
    vec2 w = p + warp * 1.1;

    float angle = 0.9 + seed * 0.6;
    mat2 rotate = mat2(cos(angle), -sin(angle), sin(angle), cos(angle));
    vec2 d = rotate * w;

    float streak = noise(vec2(d.x * 2.5, d.y * 140.0));
    float field = fract(d.y * 0.55 + fbm(w * 1.3 + t) * 0.9);
    field += (streak - 0.5) * 0.06;

    vec3 color = c0;
    color = mix(color, c1, smoothstep(0.22, 0.27, field));
    color = mix(color, c2, smoothstep(0.47, 0.52, field));
    color = mix(color, c3, smoothstep(0.72, 0.77, field));
    color = mix(color, c0, smoothstep(0.95, 1.0, field));

    color *= 0.94 + streak * 0.12;
    color += (hash(floor(gl_FragCoord.xy)) - 0.5) * 0.05;

    gl_FragColor = vec4(color, 1.0);
  }
`;

const compile = (gl: WebGLRenderingContext, type: number, source: string) => {
  const shader = gl.createShader(type);
  if (shader) {
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
  }
  return shader;
};

const linkProgram = (gl: WebGLRenderingContext) => {
  const program = gl.createProgram();
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
  if (!program || !vertex || !fragment) {
    return null;
  }
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  return gl.getProgramParameter(program, gl.LINK_STATUS) === true ? program : null;
};

type Uniforms = Record<"resolution" | "seed" | "time", WebGLUniformLocation | null>;

/** Links the program into `gl` and binds the triangle that covers the viewport. */
const prepare = (gl: WebGLRenderingContext): Uniforms | null => {
  const program = linkProgram(gl);
  if (!program) {
    return null;
  }
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, "position");
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  for (const [index, stop] of STONE.entries()) {
    gl.uniform3fv(gl.getUniformLocation(program, `c${index}`), stop);
  }
  return {
    resolution: gl.getUniformLocation(program, "resolution"),
    seed: gl.getUniformLocation(program, "seed"),
    time: gl.getUniformLocation(program, "time"),
  };
};

interface Panel {
  animate: boolean;
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
  seed: number;
  visible: boolean;
}

interface Painter {
  add: (panel: Panel) => () => void;
}

/**
 * Each frame's copy into a panel is a read back from the GPU in some browsers (Firefox), and the
 * drift moves a few pixels a second: about 30 frames a second looks the same as 120.
 */
const FRAME_MS = 30;

/**
 * One WebGL context paints every panel, each frame copied into the panel's own 2D canvas: a page
 * gets only so many contexts (8 on some phones) and past that the browser drops the oldest,
 * blanking its panel. The context is released with the last panel, through `onEmpty`.
 */
const createPainter = (onEmpty: () => void): Painter | null => {
  const source = document.createElement("canvas");
  const gl = source.getContext("webgl", { antialias: false });
  if (!gl) {
    return null;
  }
  let uniforms = prepare(gl);
  const panels = new Map<Element, Panel>();
  let frame = 0;
  let drawnAt = 0;

  const draw = (panel: Panel, ms: number) => {
    const { width, height } = panel.canvas;
    if (!uniforms || width === 0 || height === 0) {
      return;
    }
    if (source.width < width || source.height < height) {
      source.width = Math.max(source.width, width);
      source.height = Math.max(source.height, height);
    }
    gl.viewport(0, 0, width, height);
    gl.uniform2f(uniforms.resolution, width, height);
    gl.uniform1f(uniforms.seed, panel.seed);
    gl.uniform1f(uniforms.time, 20 + ms / 1000);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // The viewport is the buffer's bottom-left corner: in image rows, its last `height`.
    panel.context.drawImage(source, 0, source.height - height, width, height, 0, 0, width, height);
  };
  const animating = () => [...panels.values()].some((panel) => panel.visible && panel.animate);
  const loop = (ms: number) => {
    if (ms - drawnAt >= FRAME_MS) {
      drawnAt = ms;
      for (const panel of panels.values()) {
        if (panel.visible && panel.animate) {
          draw(panel, ms);
        }
      }
    }
    frame = animating() ? requestAnimationFrame(loop) : 0;
  };

  const resizeObserver = new ResizeObserver((entries) => {
    const ratio = Math.min(window.devicePixelRatio, 1.5);
    for (const { target } of entries) {
      const panel = panels.get(target);
      if (panel) {
        panel.canvas.width = Math.round(panel.canvas.clientWidth * ratio);
        panel.canvas.height = Math.round(panel.canvas.clientHeight * ratio);
        draw(panel, performance.now());
      }
    }
  });
  const intersectionObserver = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      const panel = panels.get(target);
      if (panel) {
        panel.visible = isIntersecting;
      }
    }
    if (frame === 0 && animating()) {
      frame = requestAnimationFrame(loop);
    }
  });
  source.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    uniforms = null;
  });
  source.addEventListener("webglcontextrestored", () => {
    uniforms = prepare(gl);
    for (const panel of panels.values()) {
      draw(panel, performance.now());
    }
  });

  return {
    add: (panel) => {
      panels.set(panel.canvas, panel);
      resizeObserver.observe(panel.canvas);
      intersectionObserver.observe(panel.canvas);
      return () => {
        panels.delete(panel.canvas);
        resizeObserver.unobserve(panel.canvas);
        intersectionObserver.unobserve(panel.canvas);
        if (panels.size > 0) {
          return;
        }
        cancelAnimationFrame(frame);
        resizeObserver.disconnect();
        intersectionObserver.disconnect();
        gl.getExtension("WEBGL_lose_context")?.loseContext();
        onEmpty();
      };
    },
  };
};

let painter: Painter | null = null;

/**
 * Paints `canvas` until the returned cleanup runs: redrawn on resize, and every frame while on
 * screen when `animate`. Nothing without WebGL, leaving the canvas clear.
 */
const paint = (canvas: HTMLCanvasElement, seed: number, animate: boolean) => {
  const context = canvas.getContext("2d");
  painter ??= createPainter(() => {
    painter = null;
  });
  return context && painter
    ? painter.add({ animate, canvas, context, seed, visible: false })
    : undefined;
};

/**
 * Painterly color fields with brush streaks, drifting while on screen and still under reduced
 * motion. `seed` shifts the composition, so no two panels look alike.
 */
export const PaintShader = ({ seed, className }: { seed: number; className?: string }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reducedMotion = useReducedMotion();

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the canvas, which the shared WebGL painter draws from mount until the cleanup, anew for another seed or motion preference
  useEffect(() => {
    const canvas = canvasRef.current;
    return canvas ? paint(canvas, seed, !reducedMotion) : undefined;
  }, [seed, reducedMotion]);

  return <canvas ref={canvasRef} aria-hidden="true" className={className} />;
};
