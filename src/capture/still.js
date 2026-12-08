import { Renderer } from '../gl/renderer.js';
import { World } from '../sim/world.js';

/**
 * Render one frame of `world` at an arbitrary size into a PNG. If the size has a
 * different aspect ratio than the world, positions are stretched to fit the frame.
 *
 * @param {{ world: World, width: number, height: number,
 *           look: import('../gl/renderer.js').Look }} options
 * @returns {Promise<Blob>}
 */
export async function renderStill({ world, width, height, look }) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const renderer = new Renderer(canvas, { preserveDrawingBuffer: true });
  try {
    const frame = World.createFrame();
    world.pack(frame, 1, World.remap(world.aspect, width / height));
    renderer.render(frame, look);
    return await new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('The browser could not encode a PNG.'))),
        'image/png',
      );
    });
  } finally {
    renderer.dispose();
  }
}
