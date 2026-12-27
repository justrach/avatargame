// The Hearth's mark, in a square of radius one. Negative inside the mark.
// Little diamonds thicken the points of the frame as they meet the spark.
export function spark(x: number, y: number) {
  x = Math.abs(x);
  y = Math.abs(y);
  const a = Math.max(x, y);
  const b = Math.min(x, y);
  const flame = (a + b * 2.6 - 0.66) * 0.36;
  const frame = Math.abs(x + y - 0.82) * 0.707 - 0.052;
  const tip = (Math.abs(a - 0.84) + b - 0.16) * 0.707;
  return Math.min(flame, frame, tip);
}
