export const PX = 4; // pixels to a cell

export interface PaintJob {
  realm: string;
  round: number;
  /** Rows to paint, exclusive of to. An empty range requests just the field. */
  from: number;
  to: number;
  /** also send the field itself: what is where, and the landmarks */
  field: boolean;
}
