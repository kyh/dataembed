export const formatElapsed = (milliseconds: number) => {
  const tenths = Math.round(Math.max(0, milliseconds) / 100);
  const minutes = Math.floor(tenths / 600);
  const seconds = ((tenths % 600) / 10).toFixed(1);

  return minutes === 0 ? `${seconds}s` : `${minutes}m ${seconds}s`;
};
