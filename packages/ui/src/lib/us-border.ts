const MAINLAND = [
  [-130, 49],
  [-95.2, 49],
  [-95.1, 49.4],
  [-94.6, 48.75],
  [-92, 48.35],
  [-89.6, 48],
  [-88.4, 48.3],
  [-84.9, 46.9],
  [-84.4, 46.5],
  [-83.5, 46.1],
  [-83.5, 45.8],
  [-82.5, 45.3],
  [-82.4, 43],
  [-82.5, 42.6],
  [-83.1, 42.25],
  [-83.1, 42],
  [-82.7, 41.7],
  [-79.8, 42.5],
  [-78.9, 42.85],
  [-79.05, 43.27],
  [-79.2, 43.45],
  [-76.8, 43.63],
  [-76.3, 44.2],
  [-75, 45],
  [-71.5, 45],
  [-70.8, 45.4],
  [-70.25, 45.95],
  [-70, 46.7],
  [-69.2, 47.45],
  [-68.3, 47.36],
  [-67.8, 47.07],
  [-67.8, 45.7],
  [-67, 44.8],
  [-65, 43],
  [-70, 32],
  [-79.3, 27],
  [-79.6, 25],
  [-80, 24.3],
  [-83.5, 24.3],
  [-97.1, 25.85],
  [-97.4, 25.85],
  [-99.1, 26.4],
  [-99.5, 27.5],
  [-100.3, 28.28],
  [-101.4, 29.77],
  [-102.3, 29.88],
  [-102.7, 29.7],
  [-103.15, 28.98],
  [-104.5, 29.6],
  [-104.9, 30.6],
  [-106.5, 31.75],
  [-108.2, 31.78],
  [-108.2, 31.33],
  [-111.07, 31.33],
  [-114.8, 32.5],
  [-117.13, 32.53],
  [-121, 32],
  [-130, 40],
] as const;

const BOXES = [
  { east: -141, north: 72, south: 50, west: -180 },
  { east: -130, north: 60, south: 54.6, west: -141 },
  { east: -154, north: 23, south: 18, west: -161 },
];

const isOnMainland = (longitude: number, latitude: number) => {
  let inside = false;
  let before = MAINLAND.at(-1) ?? MAINLAND[0];

  for (const corner of MAINLAND) {
    const [x, y] = corner;
    const [fromX, fromY] = before;

    if (
      y > latitude !== fromY > latitude &&
      longitude < ((fromX - x) * (latitude - y)) / (fromY - y) + x
    ) {
      inside = !inside;
    }

    before = corner;
  }

  return inside;
};

/** Whether a place is in the US or the sea off it, to some kilometers: the border is drawn rough. */
export const isInUs = ({ latitude, longitude }: { latitude: number; longitude: number }) =>
  isOnMainland(longitude, latitude) ||
  BOXES.some(
    ({ east, north, south, west }) =>
      longitude >= west && longitude <= east && latitude >= south && latitude <= north,
  );
