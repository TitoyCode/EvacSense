import { detectEnclosedSpaces } from './floorPlanGeometry';

test('returns closed rectangles and ignores the exterior and rooms with an open wall', () => {
  const width = 60, height = 42;
  const pixels = new Uint8ClampedArray(width * height * 4).fill(255);
  function drawRoom(xMin, xMax, gap) {
    for (let y = 8; y <= 30; y++) {
      for (let x = xMin; x <= xMax; x++) {
        if (x !== xMin && x !== xMax && y !== 8 && y !== 30) continue;
        if (gap && y === 30 && x === xMin + 4) continue;
        const index = (y * width + x) * 4;
        pixels.fill(0, index, index + 3);
      }
    }
  }
  drawRoom(6, 25, false);
  drawRoom(33, 53, true);
  expect(detectEnclosedSpaces(pixels, width, height)).toEqual([
    { left: 7, top: 9, right: 25, bottom: 30, count: 18 * 21 },
  ]);
});
