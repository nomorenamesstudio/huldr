// Task 2 owns this module; Task 3 only needs the type, so it lands here as a
// one-type stub and the merge keeps Task 2's implementation.
// Image px; rx, ry = dense-zone half-axes; strength = max(rx, ry).
export type Impact = { x: number; y: number; rx: number; ry: number; strength: number };
