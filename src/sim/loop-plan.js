/**
 * Planning a seamless loop: pre-simulate the clip plus a tail, then cross-fade the
 * tail into the start in the field domain. GPU-free so it can be unit tested.
 */
import { World } from './world.js';

const smoothstep = (t) => t * t * (3 - 2 * t);

/** Copy a stored state into a frame, scaling every contribution by `w`. */
export function appendState(frame, state, w) {
  const { blobs, ripples } = frame;
  let bc = frame.blobCount;
  for (let i = 0; i < state.blobCount && bc < blobs.length / 4; i++, bc++) {
    const s = i * 4;
    const o = bc * 4;
    blobs[o] = state.blobs[s];
    blobs[o + 1] = state.blobs[s + 1];
    blobs[o + 2] = state.blobs[s + 2] * w;
    blobs[o + 3] = state.blobs[s + 3];
  }
  let rc = frame.rippleCount;
  for (let i = 0; i < state.rippleCount && rc < ripples.length / 4; i++, rc++) {
    const s = i * 4;
    const o = rc * 4;
    ripples[o] = state.ripples[s];
    ripples[o + 1] = state.ripples[s + 1];
    ripples[o + 2] = state.ripples[s + 2];
    ripples[o + 3] = state.ripples[s + 3] * w;
  }
  frame.blobCount = bc;
  frame.rippleCount = rc;
}

/**
 * Pre-simulate `frames + blend` packed states for a clip.
 * Exported separately so the loop maths can be tested without a GPU.
 */
export function planLoop(world, { aspect, fps, duration }) {
  const frames = Math.max(1, Math.round(duration * fps));
  const blend = Math.min(frames - 1, Math.round(Math.min(2, duration * 0.3) * fps));
  const sim = World.restore(world.snapshot());
  sim.setAspect(aspect);
  sim.level = 0; // no live microphone during an export
  const scratch = World.createFrame();
  const states = [];
  for (let k = 0; k < frames + blend; k++) {
    World.clearFrame(scratch);
    sim.pack(scratch);
    states.push({
      blobs: scratch.blobs.slice(0, scratch.blobCount * 4),
      ripples: scratch.ripples.slice(0, scratch.rippleCount * 4),
      blobCount: scratch.blobCount,
      rippleCount: scratch.rippleCount,
    });
    sim.advance(1 / fps);
  }
  return { frames, blend, states };
}

/** Fill `frame` with output frame `k` of a planned loop. */
export function composeLoopFrame(frame, plan, k) {
  World.clearFrame(frame);
  const { frames, blend, states } = plan;
  if (k < blend) {
    const w = smoothstep(k / blend);
    appendState(frame, states[k], w);
    appendState(frame, states[k + frames], 1 - w);
  } else {
    appendState(frame, states[k], 1);
  }
  return frame;
}
