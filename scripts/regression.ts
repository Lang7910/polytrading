const PENALTY = 50;

/** Ridge regression, fed one row at a time. The first feature is the constant and is not penalised. */
export class Regression {
  private readonly matrix: number[][];
  private readonly vector: number[];

  constructor(size: number) {
    this.matrix = Array.from({ length: size }, () => new Array<number>(size).fill(0));
    this.vector = new Array<number>(size).fill(0);
  }

  add(features: number[], target: number) {
    for (let row = 0; row < features.length; row += 1) {
      this.vector[row] += features[row] * target;
      for (let column = 0; column <= row; column += 1) this.matrix[row][column] += features[row] * features[column];
    }
  }

  solve(): number[] {
    const size = this.vector.length;
    const rows = this.matrix.map((row, i) =>
      row.map((_, j) => (j <= i ? this.matrix[i][j] : this.matrix[j][i]) + (i === j && i > 0 ? PENALTY : 0)),
    );
    const right = [...this.vector];
    for (let pivot = 0; pivot < size; pivot += 1) {
      for (let row = pivot + 1; row < size; row += 1) {
        const factor = rows[row][pivot] / rows[pivot][pivot];
        for (let column = pivot; column < size; column += 1) rows[row][column] -= factor * rows[pivot][column];
        right[row] -= factor * right[pivot];
      }
    }
    for (let row = size - 1; row >= 0; row -= 1) {
      for (let column = row + 1; column < size; column += 1) right[row] -= rows[row][column] * right[column];
      right[row] /= rows[row][row];
    }
    return right;
  }
}
