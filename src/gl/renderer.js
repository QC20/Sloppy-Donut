import vertexSource from './fullscreen.vert.glsl?raw';
import fragmentSource from './field.frag.glsl?raw';

export class WebGLUnavailableError extends Error {
  constructor() {
    super('WebGL 2 is not available in this browser.');
    this.name = 'WebGLUnavailableError';
  }
}

/**
 * @typedef {object} Look
 * @property {number[]} paper rgb 0..1
 * @property {number[]} ink rgb 0..1
 * @property {number[]} accent rgb 0..1
 * @property {number} band band thickness multiplier
 * @property {number} grain stipple cell size in drawing-buffer pixels
 * @property {number} seed dot pattern seed
 */

/** Draws a packed world frame (see World#pack) with the field shader. */
export class Renderer {
  /**
   * @param {HTMLCanvasElement | OffscreenCanvas} canvas
   * @param {{ preserveDrawingBuffer?: boolean }} [options]
   */
  constructor(canvas, { preserveDrawingBuffer = false } = {}) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new WebGLUnavailableError();
    this.gl = gl;
    this.lost = false;

    if ('addEventListener' in canvas) {
      canvas.addEventListener('webglcontextlost', (event) => {
        event.preventDefault();
        this.lost = true;
      });
      canvas.addEventListener('webglcontextrestored', () => {
        this.#init();
        this.lost = false;
      });
    }
    this.#init();
  }

  #init() {
    const { gl } = this;
    const program = gl.createProgram();
    gl.attachShader(program, this.#compile(gl.VERTEX_SHADER, vertexSource));
    gl.attachShader(program, this.#compile(gl.FRAGMENT_SHADER, fragmentSource));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`Shader link failed: ${gl.getProgramInfoLog(program)}`);
    }
    this.program = program;
    this.vao = gl.createVertexArray();
    const names = [
      'u_resolution',
      'u_grain',
      'u_seed',
      'u_band',
      'u_paper',
      'u_ink',
      'u_accent',
      'u_blobs',
      'u_blobCount',
      'u_ripples',
      'u_rippleCount',
    ];
    this.u = Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(program, n)]));
  }

  #compile(type, source) {
    const { gl } = this;
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
      throw new Error(`Shader compile failed: ${gl.getShaderInfoLog(shader)}`);
    }
    return shader;
  }

  /** Resize the drawing buffer. Returns true if it changed. */
  resize(width, height) {
    const { canvas } = this;
    if (canvas.width === width && canvas.height === height) return false;
    canvas.width = width;
    canvas.height = height;
    return true;
  }

  /**
   * @param {ReturnType<typeof import('../sim/world.js').World.createFrame>} frame
   * @param {Look} look
   */
  render(frame, look) {
    if (this.lost) return;
    const { gl, u, canvas } = this;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.uniform2f(u.u_resolution, canvas.width, canvas.height);
    gl.uniform1f(u.u_grain, look.grain);
    gl.uniform1ui(u.u_seed, look.seed >>> 0);
    gl.uniform1f(u.u_band, look.band);
    gl.uniform3fv(u.u_paper, look.paper);
    gl.uniform3fv(u.u_ink, look.ink);
    gl.uniform3fv(u.u_accent, look.accent);
    gl.uniform1i(u.u_blobCount, frame.blobCount);
    gl.uniform1i(u.u_rippleCount, frame.rippleCount);
    if (frame.blobCount > 0) gl.uniform4fv(u.u_blobs, frame.blobs, 0, frame.blobCount * 4);
    if (frame.rippleCount > 0) {
      gl.uniform4fv(u.u_ripples, frame.ripples, 0, frame.rippleCount * 4);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Free the GPU context (for short-lived offscreen renderers). */
  dispose() {
    const { gl } = this;
    gl.deleteProgram(this.program);
    gl.deleteVertexArray(this.vao);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
