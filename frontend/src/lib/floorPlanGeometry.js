// Find roughly rectangular light areas enclosed by dark lines. A candidate is
// only a tracing aid, since labels, furniture and missing walls can fool it.
export function detectEnclosedSpaces(pixels, width, height) {
  const visited = new Uint8Array(width * height);
  for (let i = 0; i < visited.length; i++) {
    const offset = i * 4;
    const alpha = pixels[offset + 3] / 255;
    const gray = 0.2126 * pixels[offset] + 0.7152 * pixels[offset + 1] + 0.0722 * pixels[offset + 2];
    visited[i] = gray * alpha + 255 * (1 - alpha) < 145 ? 1 : 0;
  }

  const queue = new Int32Array(visited.length);
  const spaces = [];
  const minArea = Math.max(50, width * height * 0.001);
  for (let start = 0; start < visited.length; start++) {
    if (visited[start]) continue;
    let head = 0, count = 0;
    const add = index => {
      if (!visited[index]) {
        visited[index] = 1;
        queue[count++] = index;
      }
    };
    add(start);
    let left = width, top = height, right = 0, bottom = 0;
    while (head < count) {
      const index = queue[head++];
      const x = index % width, y = Math.floor(index / width);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      if (x > 0) add(index - 1);
      if (x < width - 1) add(index + 1);
      if (y > 0) add(index - width);
      if (y < height - 1) add(index + width);
    }
    const boxWidth = right - left + 1, boxHeight = bottom - top + 1;
    if (left === 0 || top === 0 || right === width - 1 || bottom === height - 1
        || boxWidth < 8 || boxHeight < 8 || count < minArea || count < boxWidth * boxHeight * 0.72) continue;
    spaces.push({ left, top, right: right + 1, bottom: bottom + 1, count });
  }
  return spaces.sort((a, b) => b.count - a.count).slice(0, 40);
}

export async function suggestSpaces(source, planWidth, planHeight) {
  const image = new Image();
  image.src = source;
  await image.decode();
  const ratio = Math.min(1, 640 / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  return detectEnclosedSpaces(pixels, canvas.width, canvas.height).map(box => ({
    xMin: Math.round(box.left * planWidth / canvas.width),
    xMax: Math.round(box.right * planWidth / canvas.width),
    yMin: Math.round(box.top * planHeight / canvas.height),
    yMax: Math.round(box.bottom * planHeight / canvas.height),
  }));
}
